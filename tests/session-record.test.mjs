// A harness’s record of one session, deleted by its id (server/remote/host/session-record.mjs, #2426): that session’s files
// and no others, in a home folder made for the test.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { dropRecords, recordsOf } from '../server/child-record.mjs';
import { dropRecord } from '../server/remote/host/session-record.mjs';
import { hello, setup } from './remote-daemon-setup.mjs';
import { tempDir } from './temp-dirs.mjs';

const ID = '01a282d6-5ebd-7ad3-830b-0b4923f8dd0c';
const OTHER = '01a282d6-5ebd-7ad3-830b-0b4923f8dd0d';

/** A home folder that holds these files. @param {string[]} files */
function homeWith(files) {
  const home = tempDir('pb-session-record-');
  for (const f of files) {
    mkdirSync(dirname(join(home, f)), { recursive: true });
    writeFileSync(join(home, f), f);
  }
  return home;
}
const there = (/** @type {string} */ home, /** @type {string[]} */ files) => files.filter((f) => existsSync(join(home, f)));

const CLAUDE = (/** @type {string} */ id) => [
  `.claude/projects/-work-app/${id}.jsonl`,
  `.claude/projects/-work-app/${id}/subagents/agent-1.jsonl`,
  `.claude/session-env/${id}/hook.sh`,
  `.claude/file-history/${id}/a@v1`,
];
const AGY = (/** @type {string} */ id) =>
  [
    `conversations/${id}.db`,
    `conversations/${id}.db-wal`,
    `brain/${id}/.system_generated/steps/1.txt`,
    `brain/${id}/.user_uploaded/a.png`,
    `presence/${id}.lock`,
  ].map((f) => `.gemini/antigravity-cli/${f}`);

for (const [harness, files] of /** @type {const} */ ([
  ['claude-code', CLAUDE],
  ['antigravity-cli', AGY],
]))
  test(`${harness}: one session’s record goes, and every other stays`, async () => {
    const otherHarness = harness === 'claude-code' ? AGY : CLAUDE;
    const kept = [...files(OTHER), ...otherHarness(ID), '.claude/settings.json', '.gemini/antigravity-cli/settings.json'];
    const home = homeWith([...files(ID), ...kept]);
    await dropRecord({ harness, session: ID, home, env: {} });
    assert.deepEqual(there(home, files(ID)), []);
    assert.deepEqual(there(home, kept), kept);
    await dropRecord({ harness, session: ID, home, env: {} }); // already gone
  });

test('Antigravity: what the agent wrote itself stays, and is named; an empty folder of its own goes', async () => {
  for (const own of ['scratch/report.md', 'scratch/a/b.py', 'walkthrough.md']) {
    const brain = `.gemini/antigravity-cli/brain/${ID}`;
    const home = homeWith([...AGY(ID), `${brain}/${own}`]);
    const o = { harness: 'antigravity-cli', session: ID, home, env: {} };
    assert.equal(await dropRecord(o), join(home, brain));
    assert.deepEqual(there(home, [...AGY(ID), `${brain}/${own}`]), [`${brain}/${own}`]);
    rmSync(join(home, brain, own));
    assert.equal(await dropRecord(o), null);
    assert.ok(!existsSync(join(home, brain)), 'scratch, empty, goes with it');
  }
});

test('Claude Code’s folder can be another, and a link in it isn’t followed', async () => {
  const home = homeWith([`mine/${ID}.jsonl`, `set/projects/-work/${ID}.jsonl`, ...CLAUDE(ID)]);
  symlinkSync(join(home, 'mine'), join(home, 'set', 'projects', '-linked'));
  await dropRecord({ harness: 'claude-code', session: ID, home, env: { CLAUDE_CONFIG_DIR: join(home, 'set') } });
  assert.ok(!existsSync(join(home, `set/projects/-work/${ID}.jsonl`)));
  assert.ok(existsSync(join(home, `mine/${ID}.jsonl`)), 'through the link');
  assert.deepEqual(there(home, CLAUDE(ID)), CLAUDE(ID), 'in the folder it didn’t use');
});

test('#2583 Claude Code reports an inaccessible project after cleaning the next project and both history folders', async () => {
  const history = [`.claude/session-env/${ID}/hook.sh`, `.claude/file-history/${ID}/a@v1`];
  const kept = ['a', 'b'].map((name) => `.claude/projects/${name}/${OTHER}.jsonl`);
  const home = homeWith([...kept, ...history]);
  const projects = join(home, '.claude', 'projects');
  // Take the filesystem’s order so the inaccessible folder comes first.
  const [blocked, work] = (await readdir(projects, { withFileTypes: true })).map((p) => join(projects, p.name));
  const transcript = join(work, `${ID}.jsonl`);
  writeFileSync(transcript, '{}');
  mkdirSync(join(work, ID));
  chmodSync(blocked, 0o000);
  try {
    await assert.rejects(dropRecord({ harness: 'claude-code', session: ID, home, env: {} }), { code: 'EACCES', path: join(blocked, `${ID}.jsonl`) });
  } finally {
    chmodSync(blocked, 0o700);
  }
  assert.ok(!existsSync(transcript));
  assert.ok(!existsSync(join(work, ID)));
  assert.deepEqual(there(home, history), []);
  assert.deepEqual(there(home, kept), kept);
});

test('#2583 the log names the failed check without claiming a deleted transcript stays', async (t) => {
  const said = t.mock.method(console, 'error', () => {});
  const home = homeWith([...CLAUDE(ID), `.claude/projects/other/${OTHER}.jsonl`]);
  const blocked = join(home, '.claude', 'projects', 'other');
  chmodSync(blocked, 0o000);
  try {
    assert.equal(await dropRecords({ home }, { handle: 'helper' }, [{ harness: 'claude-code', session: ID }]), '');
  } finally {
    chmodSync(blocked, 0o700);
  }
  assert.deepEqual(there(home, CLAUDE(ID)), []);
  assert.equal(said.mock.callCount(), 1);
  const warning = String(said.mock.calls[0].arguments[0]);
  assert.match(warning, /couldn’t finish cleaning up @helper’s claude-code session.*EACCES/);
  assert.ok(warning.includes(join(blocked, `${ID}.jsonl`)));
  assert.doesNotMatch(warning, /stays/);
});

test('Claude Code reports a failed project listing after clearing the history it can reach', async () => {
  const history = [`.claude/file-history/${ID}/a@v1`];
  const home = homeWith(['.claude/projects', ...history]);
  const options = { harness: 'claude-code', session: ID, home, env: {} };
  await assert.rejects(dropRecord(options), { code: 'ENOTDIR' });
  assert.deepEqual(there(home, history), []);
  const projects = join(home, '.claude', 'projects');
  const moved = { ...options, env: { CLAUDE_CONFIG_DIR: join(projects, 'config') } };
  await assert.rejects(dropRecord(moved), { code: 'ENOTDIR' });
  rmSync(projects);
  await dropRecord(options); // No projects folder is fine.
  await dropRecord(moved); // So is a missing config folder.
});

test('Claude Code reports a linked CLAUDE_CONFIG_DIR even with a trailing slash and leaves its target alone', async () => {
  const home = homeWith(CLAUDE(ID));
  const root = join(home, 'config');
  symlinkSync(join(home, '.claude'), root);
  const env = { CLAUDE_CONFIG_DIR: `${root}/` };
  await assert.rejects(dropRecord({ harness: 'claude-code', session: ID, home, env }), { message: `Skipped “${root}/” because it’s a symbolic link.` });
  assert.deepEqual(there(home, CLAUDE(ID)), CLAUDE(ID));
});

test('a host reports a linked .claude folder in its reply and leaves the transcript alone', async (t) => {
  const host = setup();
  t.after(host.done);
  const { send, msgs } = await hello(host);
  const home = homeWith(CLAUDE(ID));
  const root = join(host.home, '.claude');
  symlinkSync(join(home, '.claude'), root);
  send('place', { id: 'p1', do: 'forget', harness: 'claude-code', session: ID });
  assert.deepEqual(await msgs.next('placed'), { type: 'placed', id: 'p1', why: `Skipped “${root}” because it’s a symbolic link.` });
  assert.deepEqual(there(home, CLAUDE(ID)), CLAUDE(ID));
});

test('Claude Code skips links to the projects and history folders', async () => {
  for (const folder of ['.claude/projects', '.claude/session-env', '.claude/file-history']) {
    const home = homeWith(CLAUDE(ID));
    const link = join(home, folder);
    renameSync(link, join(home, 'mine'));
    symlinkSync(join(home, 'mine'), link);
    await dropRecord({ harness: 'claude-code', session: ID, home, env: { CLAUDE_CONFIG_DIR: `${home}/.claude/` } });
    const kept = CLAUDE(ID).filter((file) => file.startsWith(`${folder}/`));
    assert.deepEqual(there(home, CLAUDE(ID)), kept, folder);
  }
});

test('Codex deletes its own, and its words say why when it can’t', async () => {
  /** @type {any[]} */
  const asked = [];
  const run = /** @type {any} */ (
    (
      /** @type {string} */ bin,
      /** @type {string[]} */ args,
      /** @type {any} */ o,
      /** @type {(e: Error | null, out: string, err: string) => void} */ done,
    ) => {
      asked.push([bin, ...args, o.env.CODEX_HOME]);
      const ok = args.at(-1) === ID;
      setImmediate(() => done(ok ? null : new Error('Command failed'), '', ok ? '' : 'Error: failed to delete session\n'));
      return {};
    }
  );
  const o = { harness: 'codex', home: '/nowhere', env: { CODEX_HOME: '/set' }, codex: '/bin/codex', run };
  await dropRecord({ ...o, session: ID });
  assert.deepEqual(asked, [['/bin/codex', 'delete', '--force', ID, '/set']]);
  await assert.rejects(dropRecord({ ...o, session: OTHER }), { message: 'Error: failed to delete session' });
  await assert.rejects(dropRecord({ ...o, session: ID, codex: null }), /isn’t there/);
});

test('what isn’t a session’s id, or a harness it knows, deletes nothing', async () => {
  const home = homeWith(CLAUDE(ID));
  for (const session of ['', '.', '..', '*', `${ID}/..`, `../${ID}`, ID.toUpperCase()])
    await assert.rejects(dropRecord({ harness: 'claude-code', session, home, env: {} }), /can’t tell/);
  await assert.rejects(dropRecord({ harness: 'kiro-cli', session: ID, home, env: {} }), /can’t tell/);
  assert.deepEqual(there(home, CLAUDE(ID)), CLAUDE(ID));
});

test('only a temporary agent’s own sessions count: never one you keep, nor an id another agent has', () => {
  const se = { id: 'se_1', backendState: { claudeSessionId: ID, codexThreadId: OTHER, agySessionId: null } };
  const rt = { store: { state: { sessions: { se_1: se, se_2: { id: 'se_2', backendState: { codexThreadId: OTHER } } } } } };
  assert.deepEqual(recordsOf(rt, se, { child: { by: 'se_2' } }), [{ harness: 'claude-code', session: ID }]);
  assert.deepEqual(recordsOf(rt, se, {}), []);
});
