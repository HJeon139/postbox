// Postbox’s skills on the backends that don’t read Claude Code plugins (server/adapters/agent-plugin.mjs): Antigravity
// gets a copy in the turn’s workspace plugin, Kiro a skill:// resource in the turn’s agent file, and Codex an extra
// skills root on its app-server. A turn on a host gets the copy the host install ships there, under
// ~/.postbox-remote/<version>/agent-plugin (#207), and POSTBOX_AGENT_SKILLS=off leaves them out.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AGENT_PLUGIN, agentSkillFiles, agentSkills } from '../server/adapters/agent-plugin.mjs';
import { agyPlugin, agySkillFiles, PLUGIN_DIR, writeAgyPlugin } from '../server/adapters/agy-plugin.mjs';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { addPostboxSkills } from '../server/adapters/codex-thread.mjs';
import { KiroCliAdapter, kiroAgent } from '../server/adapters/kiro-cli.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { fakeCtx, fakeSpawn, fixture } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

const SKILLS = join(AGENT_PLUGIN, 'skills');
const OFF = { POSTBOX_AGENT_SKILLS: 'off' };
/** A turn’s ctx.remote, as far as the skills’ paths need it: the daemon’s welcome names the host’s home. */
const REMOTE = { version: '0.99.1', welcome: { home: '/home/user' } };
const HOST_SKILLS = '/home/user/.postbox-remote/0.99.1/agent-plugin/skills';

test('the skills folder and its files, and none when POSTBOX_AGENT_SKILLS=off', async () => {
  assert.equal(agentSkills({}), SKILLS);
  assert.equal(agentSkills(OFF), null);
  const files = await agentSkillFiles(['visual-explainer'], {});
  assert.equal(files['visual-explainer/SKILL.md'], readFileSync(join(SKILLS, 'visual-explainer', 'SKILL.md'), 'utf8'));
  assert.ok(files['visual-explainer/references/brief.md'], 'the references come too, since SKILL.md links to them');
  assert.deepEqual(await agentSkillFiles(['visual-explainer'], OFF), {});
  assert.deepEqual(await agentSkillFiles([], {}), {}, 'only the skills named');
});

test('Antigravity: a persona’s plugin holds only the skills it keeps on (#207)', async () => {
  assert.ok((await agySkillFiles({}))['visual-explainer/SKILL.md'], 'all on by default');
  assert.deepEqual(await agySkillFiles({ skillsOff: ['postbox:visual-explainer'] }), {});
});

test('Antigravity: the skills go in the plugin’s skills folder, as written to disk', async () => {
  const skills = await agentSkillFiles(['visual-explainer'], {});
  const files = agyPlugin({ mcpUrl: 'http://127.0.0.1:1/mcp', rules: 'R', skills });
  assert.equal(files['skills/visual-explainer/SKILL.md'], skills['visual-explainer/SKILL.md']);
  assert.ok(!Object.keys(agyPlugin({ mcpUrl: 'u', rules: 'R' })).some((p) => p.startsWith('skills/')), 'none when there are none');
  const dir = join(tempDir('pb-agy-skills-'), PLUGIN_DIR);
  await writeAgyPlugin(dir, files);
  assert.equal(readFileSync(join(dir, 'skills', 'visual-explainer', 'references', 'shapes.md'), 'utf8'), skills['visual-explainer/references/shapes.md']);
});

test('Antigravity: the skills are in the plugin while agy runs, and gone with it after', async () => {
  const root = tempDir('pb-agy-skills-turn-');
  const lines = readFileSync(new URL('fixtures/antigravity-cli/block.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n');
  const seen = [];
  const spawnImpl = (_bin, _args, opts) => {
    seen.push({ cwd: opts.cwd, skill: existsSync(join(opts.cwd, PLUGIN_DIR, 'skills', 'visual-explainer', 'SKILL.md')) });
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => {} });
    setImmediate(() => {
      child.stdout.end(`${lines.join('\n')}\n`);
      child.stderr.end();
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    env: {},
  });
  await adapter.deliver(
    {},
    { kind: 'user', text: 'Hi.' },
    fakeCtx({ persona: { handle: 'gem', model: 'gemini-3.8-flash-high', permissionMode: 'ask', tools: [] } }),
  );
  assert.deepEqual(
    seen.map((s) => s.skill),
    [true],
  );
  assert.ok(!existsSync(join(seen[0].cwd, PLUGIN_DIR)), 'the plugin, skills and all, is removed');
});

test('Kiro: the agent file names the skills as a resource here, and the host’s copy on a host; none when they’re off', () => {
  const turn = { name: 'x', persona: { handle: 'kiro' }, guide: 'g', folders: [] };
  const shim = { command: 'node', args: [] };
  assert.deepEqual(kiroAgent({ ...turn, mcpUrl: 'u' }).resources, [`skill://${SKILLS}/visual-explainer/SKILL.md`]);
  assert.deepEqual(kiroAgent({ ...turn, shim, remote: REMOTE }).resources, [`skill://${HOST_SKILLS}/visual-explainer/SKILL.md`], 'the host’s copy (#207)');
  assert.equal(kiroAgent({ ...turn, shim }).resources, undefined, 'a shim without its remote never gets this computer’s path');
  assert.equal(kiroAgent({ ...turn, mcpUrl: 'u', skills: agentSkills(OFF) }).resources, undefined);
  assert.equal(kiroAgent({ ...turn, shim, remote: REMOTE, skills: agentSkills(OFF, REMOTE) }).resources, undefined, 'off on a host too');
  const unticked = { ...turn, persona: { handle: 'kiro', skillsOff: ['postbox:visual-explainer'] }, mcpUrl: 'u' };
  assert.equal(kiroAgent(unticked).resources, undefined, 'a persona that turned it off (#207)');
  assert.equal(kiroAgent({ ...unticked, shim, remote: REMOTE }).resources, undefined, 'on a host too');
});

test('Kiro: a turn’s agent file loads the skills', async () => {
  const root = tempDir('pb-kiro-skills-');
  const seen = [];
  const spawnImpl = /** @type {any} */ (fakeSpawn([{ lines: fixture('first'), code: 0 }], seen));
  const adapter = new KiroCliAdapter({ workRoot: join(root, 'work'), isolatedHome: join(root, 'home'), spawnImpl, env: {} });
  await adapter.deliver({}, { kind: 'user', text: 'Hi.' }, fakeCtx());
  assert.deepEqual(seen[0].agentFile.resources, [`skill://${SKILLS}/visual-explainer/SKILL.md`]);
});

test('Codex: the skills root is set here, the host’s copy on a host, none when off, and an older Codex goes on without it', async () => {
  const calls = [];
  const request = async (method, params) => {
    calls.push({ method, params });
    return {};
  };
  assert.equal(await addPostboxSkills(request, { env: {} }), true);
  assert.deepEqual(calls, [{ method: 'skills/extraRoots/set', params: { extraRoots: [SKILLS] } }]);
  assert.equal(await addPostboxSkills(request, { remote: REMOTE, env: {} }), true);
  assert.deepEqual(calls[1], { method: 'skills/extraRoots/set', params: { extraRoots: [HOST_SKILLS] } }, 'the host’s copy (#207)');
  assert.equal(await addPostboxSkills(request, { env: OFF }), false);
  assert.equal(await addPostboxSkills(request, { remote: REMOTE, env: OFF }), false, 'off on a host too');
  const unticked = { skillsOff: ['postbox:visual-explainer'] };
  assert.equal(await addPostboxSkills(request, { env: {}, persona: unticked }), false, 'a persona that turned it off (#207)');
  assert.equal(await addPostboxSkills(request, { remote: REMOTE, env: {}, persona: unticked }), false, 'on a host too');
  assert.equal(calls.length, 2);
  const unknown = () => Promise.reject(Object.assign(new Error('unknown method'), { code: -32601 }));
  assert.equal(await addPostboxSkills(unknown, { env: {}, log: () => {} }), false);
});

test('Codex: a turn sets the skills root before it opens the thread', async () => {
  const seen = [];
  const adapter = new CodexAdapter({ workRoot: tempDir('pb-codex-skills-'), spawnImpl: () => fakeAppServer(seen) });
  const ctx = {
    persona: { handle: 'critic', permissionMode: 'acceptEdits' },
    handles: ['critic'],
    state: {},
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=s1',
    text: () => {},
    activity: () => {},
    status: () => {},
    saveState: () => {},
    checkpoint: () => {},
    pathOf: () => null,
  };
  await adapter.deliver({}, { kind: 'user', text: 'Hi.' }, ctx);
  const methods = seen.map((x) => x.method);
  assert.deepEqual(seen.find((x) => x.method === 'skills/extraRoots/set')?.params, { extraRoots: [SKILLS] });
  assert.ok(methods.indexOf('skills/extraRoots/set') < methods.indexOf('thread/start'), methods.join(', '));
});

// #2017: Codex answering skills/extraRoots/set with an error left no trace: the turn went on without Postbox’s skills,
// and nothing said why. Found in #1986’s real-host check, which had to replay the call by hand to see its answer.
test('#2017 Codex: a failed skills/extraRoots/set is logged with its error, and the turn goes on without the skills', async () => {
  /** @type {string[]} */
  const logged = [];
  const log = (/** @type {string} */ line) => logged.push(line);
  const failing = () => Promise.reject(Object.assign(new Error('skills root /nowhere is not a directory'), { code: -32603 }));
  assert.equal(await addPostboxSkills(failing, { env: {}, persona: { handle: 'critic' }, log }), false, 'the turn goes on');
  assert.equal(logged.length, 1);
  assert.match(logged[0], /@critic/);
  assert.match(logged[0], /skills\/extraRoots\/set/);
  assert.match(logged[0], /skills root \/nowhere is not a directory/);
  assert.match(logged[0], /-32603/);
  assert.match(logged[0], /without/);
  // The same failure on every turn is logged once, so a Codex that lacks the call doesn’t fill the log.
  await addPostboxSkills(failing, { env: {}, persona: { handle: 'critic' }, log });
  assert.equal(logged.length, 1, 'logged once');
});

// Critic’s review of #2055: the same, through the adapter. Codex’s app-server answers skills/extraRoots/set with an
// error; Postbox logs it, opens the thread anyway, and the turn completes.
test('#2017 Codex: a turn whose app-server refuses the skills root logs why, and still completes', async () => {
  const seen = [];
  const skillsError = { code: -32602, message: 'invalid skills root: not a directory' };
  const adapter = new CodexAdapter({ workRoot: tempDir('pb-codex-skills-refused-'), spawnImpl: () => fakeAppServer(seen, { skillsError }) });
  /** @type {string[]} */
  const said = [];
  const ctx = {
    persona: { handle: 'critic', permissionMode: 'acceptEdits' },
    handles: ['critic'],
    state: {},
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=s1',
    text: (/** @type {string} */ t) => said.push(t),
    activity: () => {},
    status: () => {},
    saveState: () => {},
    checkpoint: () => {},
    pathOf: () => null,
  };
  /** @type {string[]} */
  const logged = [];
  const error = console.error;
  console.error = (/** @type {any[]} */ ...a) => logged.push(a.join(' '));
  try {
    await adapter.deliver({}, { kind: 'user', text: 'Hi.' }, ctx);
  } finally {
    console.error = error;
  }
  const methods = seen.map((x) => x.method);
  assert.ok(methods.includes('thread/start') && methods.includes('turn/start'), `the turn went on: ${methods.join(', ')}`);
  assert.deepEqual(
    logged.filter((l) => /skills\/extraRoots\/set/.test(l)),
    [
      'Postbox couldn’t give @critic’s Codex turn its skills: skills/extraRoots/set failed (“invalid skills root: not a directory (-32602)”), so the turn runs without them.',
    ],
  );
});

// #2017: a turn that ended while the call waited (Stop, a crash, a lost host) fails with that error and doesn’t run, so
// nothing says it runs without the skills.
test('#2017 Codex: a turn that ends while skills/extraRoots/set waits logs nothing about the skills', async () => {
  /** @type {string[]} */
  const logged = [];
  const gone = () => Promise.reject(new Error('Codex app-server exited with code null (panicked at pid 41)'));
  assert.equal(await addPostboxSkills(gone, { env: {}, log: (/** @type {string} */ l) => logged.push(l) }), false);
  assert.deepEqual(logged, []);
});
