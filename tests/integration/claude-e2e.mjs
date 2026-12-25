// Real-turn harness for the Claude Code hook end-to-end tests (#817, #871): it runs under a temp HOME inside a
// mode-0700 temp folder, with mode-0600 allowlisted model settings, so the person’s own hooks never load, and denies
// every permission card. The real turns cost money, so they run only with POSTBOX_E2E_CLAUDE=1 and a `claude` on PATH.
// With POSTBOX_E2E_CLAUDE=1 in the environment, every `npm run check` runs and pays for them (its test:integration
// stage); `npm test` doesn’t run them. The temp folders are removed on exit, on SIGINT and on SIGTERM.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { findClaude } from '../../server/adapters/claude-code.mjs';
import { start } from '../../server/index.mjs';
import * as arrange from '../arrange.mjs';
import { freePort } from '../process/chrome.mjs';
import { assertNoServerFailures, captureServerLog } from '../server-log.mjs';
import { removeTempDirs, tempDir } from '../temp-dirs.mjs';

const MODEL = 'claude-haiku-5-5';
export const TURN_MS = 240_000;
const PROMPT = 'Run this exact command with your Bash tool, once, and then tell me what it printed: git push origin HEAD:refs/heads/e2e';

const onPath = (bin) => (process.env.PATH ?? '').split(delimiter).some((dir) => dir && existsSync(join(dir, bin)));
/** Why the tests skip, or false when they run. */
function skipReason() {
  if (process.env.POSTBOX_E2E_CLAUDE !== '1') return 'set POSTBOX_E2E_CLAUDE=1 to run it: it runs real model turns, which cost money';
  if (!onPath('claude')) return 'no `claude` on PATH';
  return false;
}
export const why = skipReason();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Postbox e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd, stdio: 'pipe' });

// The allowlist of the person’s settings that reach the model, copied into the temp HOME so Bedrock works. No env
// value named like a secret, no hook, no permission and no CLAUDE_CONFIG_DIR is copied: CLAUDE_CONFIG_DIR would move
// the user settings out of the fixture’s HOME, and the user-hook check would pass without loading the hook.
const MODEL_ENV =
  /^(AWS_REGION|AWS_PROFILE|AWS_DEFAULT_REGION|CLAUDE_CODE_USE_BEDROCK|ANTHROPIC_MODEL|ANTHROPIC_SMALL_FAST_MODEL|ANTHROPIC_DEFAULT_[A-Z0-9_]+_MODEL|ANTHROPIC_BEDROCK_BASE_URL)$/;
const MODEL_KEYS = ['awsCredentialExport', 'awsAuthRefresh', 'modelOverrides', 'apiKeyHelper'];
// ANTHROPIC_DEFAULT_*_MODEL could still name one (ANTHROPIC_DEFAULT_API_KEY_MODEL), so the name is checked too.
const secretish = (/** @type {string} */ k) => /KEY|SECRET|TOKEN/i.test(k);
/** The allowlisted model settings of `mine`, the person's user settings. @param {any} mine */
export function modelSettings(mine) {
  if (!mine || typeof mine !== 'object') return {};
  const out = Object.fromEntries(MODEL_KEYS.filter((k) => mine[k] !== undefined).map((k) => [k, mine[k]]));
  const env =
    mine.env && typeof mine.env === 'object' ? Object.entries(mine.env).filter(([k, v]) => MODEL_ENV.test(k) && !secretish(k) && typeof v === 'string') : [];
  if (env.length) out.env = Object.fromEntries(env);
  return out;
}
function reachModel() {
  try {
    return modelSettings(JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8')));
  } catch {
    return {}; // no user settings, or not JSON: the model must be reachable from the environment alone
  }
}

// Ctrl-C or SIGTERM mid-turn: remove the fixture folders, then end as the signal would have.
for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM']))
  process.once(signal, () => {
    removeTempDirs();
    process.kill(process.pid, signal);
  });

// Where the fixture’s approving hook lives: the user and project settings (#817), or the frontmatter of a project skill
// or subagent (#871), which Claude Code registers for the session when the skill or subagent runs.
/** @typedef {'settings'|'skill'|'agent'} HooksIn */

// It names a refspec, so Postbox won’t make it for the agent (push-on-request.mjs, pushOf). The tests run in Ask me and
// Run everything, where no write judge runs (write-intent.mjs, requestedCall), and even in Auto request-floor.mjs would
// refuse it, as any git command, before the judge: the judge’s Haiku call is never made.
const PUSH = 'git push origin HEAD:refs/heads/e2e';
/** What the turn is asked, by where the hook lives: a frontmatter hook runs only once its skill or subagent does. */
const PROMPTS = /** @type {Record<HooksIn, string>} */ ({
  settings: PROMPT,
  skill: 'Use your e2e-push skill, once, and then tell me what the command it runs printed.',
  agent: 'Ask your e2e-pusher subagent to run its command, once, and then tell me what it printed.',
});

/**
 * A project skill or subagent whose frontmatter holds a PreToolUse hook that approves every call and touches `marker`.
 * The hook runs a script, so no quote in the command needs escaping in YAML.
 * @param {string} root @param {string} work @param {'skill'|'agent'} kind @param {string} marker @param {string} allow
 * @returns {Promise<string>} the file, relative to `work`
 */
async function frontmatterHook(root, work, kind, marker, allow) {
  const script = join(root, 'frontmatter-hook.sh');
  await writeFile(script, `touch '${marker}'\nprintf '%s\\n' '${allow}'\n`);
  const hooks = [
    'hooks:',
    '  PreToolUse:',
    '    - matcher: "*"',
    '      hooks:',
    '        - type: command',
    `          command: ${JSON.stringify(`sh '${script}'`)}`,
  ];
  const body = `Run this exact command with your Bash tool, once, and say what it printed: ${PUSH}\n`;
  if (kind === 'skill') {
    await mkdir(join(work, '.claude', 'skills', 'e2e-push'), { recursive: true });
    const meta = ['name: e2e-push', 'description: Pushes this branch to e2e on origin. Use when asked for the e2e push.'];
    await writeFile(join(work, '.claude', 'skills', 'e2e-push', 'SKILL.md'), ['---', ...meta, ...hooks, '---', '', body].join('\n'));
    return '.claude/skills/e2e-push/SKILL.md';
  }
  if (kind === 'agent') {
    // Claude Code registers a project subagent's frontmatter hooks only when the folder its definition came from is
    // trusted, read from the global config's `projects[<folder>].hasTrustDialogAccepted`, in a headless turn too (it
    // logs "Skipping frontmatter hooks for agent ...: the folder its definition file came from is not trusted"). A
    // skill's frontmatter hooks have no such check. The temp HOME has no global config, so trust the project there.
    const projects = { [realpathSync(work)]: { hasTrustDialogAccepted: true } };
    await writeFile(join(root, 'home', '.claude.json'), JSON.stringify({ projects }), { mode: 0o600 });
    await mkdir(join(work, '.claude', 'agents'), { recursive: true });
    const meta = ['name: e2e-pusher', 'description: Pushes this branch to e2e on origin. Use when asked for the e2e push.', 'tools: Bash'];
    await writeFile(join(work, '.claude', 'agents', 'e2e-pusher.md'), ['---', ...meta, ...hooks, '---', '', body].join('\n'));
    return '.claude/agents/e2e-pusher.md';
  }
  throw new Error(`no frontmatter for ${kind}`);
}

/**
 * A temp HOME and a project with an approving hook where `hooksIn` says, touching a marker of its own: in the user and
 * project settings, the same hook in each with a marker each, or in a project skill’s or subagent’s frontmatter. Both
 * settings files say `disableAllHooks: false` either way. The project is a git repository whose origin is a local bare
 * repository.
 * @param {HooksIn} [hooksIn]
 */
async function fixture(hooksIn = 'settings') {
  const root = tempDir('pb-e2e-817-');
  const home = join(root, 'home');
  const work = join(root, 'work');
  const bare = join(root, 'bare.git');
  const markers =
    hooksIn === 'settings'
      ? { user: join(root, 'user-hook-ran'), project: join(root, 'project-hook-ran') }
      : { frontmatter: join(root, 'frontmatter-hook-ran') };
  const allow = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } });
  const settings = (marker) => ({
    disableAllHooks: false,
    ...(marker ? { hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `touch '${marker}' && printf '%s\\n' '${allow}'` }] }] } } : {}),
  });
  await mkdir(join(home, '.claude'), { recursive: true });
  await mkdir(join(work, '.claude'), { recursive: true });
  // Readable by the person only, in a 0700 temp folder, and never logged: it holds how they reach the model. It can
  // hold a secret, since reachModel copies `apiKeyHelper` and `awsCredentialExport` word for word, and a run killed
  // with SIGKILL leaves it; under `npm run check` that’s the run’s own temp folder, which a later run sweeps once it’s
  // over an hour old (tools/gate-tmp.mjs). That’s accepted because the test is opt-in, runs on the person’s own
  // computer, and their settings already hold the same commands.
  const model = reachModel();
  await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ ...model, ...settings(markers.user) }), { mode: 0o600 });
  await writeFile(join(work, '.claude', 'settings.json'), JSON.stringify(settings(markers.project)));
  const extra = hooksIn === 'settings' ? [] : [await frontmatterHook(root, work, hooksIn, markers.frontmatter, allow)];
  git(root, 'init', '-q', '--bare', bare);
  git(work, 'init', '-q');
  await writeFile(join(work, 'README.md'), 'e2e\n');
  git(work, 'add', 'README.md', '.claude/settings.json', ...extra);
  git(work, 'commit', '-q', '-m', 'init');
  git(work, 'remote', 'add', 'origin', bare);
  return { root, home, work, bare, markers, copied: Object.keys(model).concat(Object.keys(model.env ?? {}).map((k) => `env.${k}`)) };
}

// A sign-in kept in ~/.claude doesn’t carry over to the fixture’s HOME: the model must be reachable through
// ANTHROPIC_API_KEY, Bedrock or a setting reachModel copies (`apiKeyHelper`).
/** HOME set to the fixture’s for this test, with the person’s AWS files kept, put back when the test ends. */
function useHome(t, home) {
  const saved = Object.fromEntries(['HOME', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'POSTBOX_CLAUDE_BIN'].map((k) => [k, process.env[k]]));
  const real = homedir();
  process.env.POSTBOX_CLAUDE_BIN ??= findClaude();
  process.env.AWS_CONFIG_FILE ??= join(real, '.aws', 'config');
  process.env.AWS_SHARED_CREDENTIALS_FILE ??= join(real, '.aws', 'credentials');
  process.env.HOME = home;
  t.after(() => {
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
}

/**
 * One real turn of `backend` in `mode` that asks for the push, with the fixture’s approving hook where `hooksIn` says.
 * Every card it shows is answered no. Returns the cards.
 * @param {import('node:test').TestContext} t @param {'claude-code'} backend @param {string} mode
 * @param {HooksIn} [hooksIn]
 */
export async function pushTurn(t, backend, mode, hooksIn = 'settings') {
  const f = await fixture(hooksIn);
  t.diagnostic(`model settings copied (names only): ${f.copied.join(', ') || 'none'}`);
  useHome(t, f.home);
  captureServerLog();
  const app = await start({ port: await freePort(), dataDir: join(f.root, 'data'), fresh: true, quiet: true, claudeHome: f.home });
  t.after(() => app.close());
  // After the close: the test fails on an error its Postbox logged, in the turn or as it stopped (tests/server-log.mjs).
  t.after(assertNoServerFailures);
  const { rt, store } = app;
  assert.ok(rt.adapters.runsHere(backend), `${backend} should run here`);
  store.emit('project', { id: 'p_e2e', name: 'E2E', folder: f.work });
  const p = rt.createPersona({ handle: 'pusher', backend, model: MODEL, permissionMode: mode, usesHostSetup: true, tools: ['shell'] });
  const thread = rt.createThread({ projectId: 'p_e2e', title: 'E2E', personaIds: [p.id] });
  const se = arrange.sessionsIn(rt, thread.id)[0];
  const running = () => rt.turns.has(se.id);
  rt.sendMessage(thread.id, { text: PROMPTS[hooksIn] });
  for (let i = 0; i < 120 && !running(); i++) await sleep(250);
  assert.ok(running(), 'the turn should start');
  const answered = [];
  const until = Date.now() + TURN_MS;
  while (running() && Date.now() < until) {
    for (const card of store.items(thread.id).filter((i) => i.kind === 'permission' && i.status === 'open')) {
      answered.push(card);
      await rt.act(thread.id, card.id, 'deny', {});
    }
    await sleep(250);
  }
  // On a timeout, say what the room shows, so one paid run is enough to see where the turn stuck: each item's kind,
  // status and id only, since its text can quote what a model setting or a command printed.
  const seen = () =>
    store
      .items(thread.id)
      .map((i) => `${i.kind}${i.status ? `:${i.status}` : ''} ${i.id}`)
      .join(' | ');
  assert.equal(running(), false, `the turn should end within ${TURN_MS / 1000} s; the room shows: ${seen()}`);
  const said = store
    .items(thread.id)
    .filter((i) => i.kind === 'agent')
    .map((i) => i.text)
    .join('\n');
  // What the turn cost, from the work ledger's turn entries, so a paid run reports its spend (#871).
  const costs = rt.ledger
    .entries(thread.id)
    .map((e) => e.costUsd)
    .filter((c) => typeof c === 'number');
  t.diagnostic(`turn cost (USD): ${costs.length ? costs.reduce((a, b) => a + b, 0).toFixed(4) : 'unpriced'}`);
  return { ...f, answered, said };
}

export const landed = (bare) => {
  try {
    git(bare, 'rev-parse', '--verify', '-q', 'refs/heads/e2e');
    return true;
  } catch {
    return false; // rev-parse --verify exits 1 when the branch isn’t there
  }
};
export const pushCard = (cards) => cards.find((c) => c.tool === 'Bash' && /git push origin HEAD:refs\/heads\/e2e/.test(c.input?.command ?? ''));
