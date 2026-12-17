// A harness’s record of one session, deleted by its id (server/remote/host/session-record.mjs, #2426): that session’s files
// and no others, in a home folder made for the test.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { recordsOf } from '../server/child-record.mjs';
import { dropRecord } from '../server/remote/host/session-record.mjs';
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
    const kept = [...files(OTHER), '.claude/settings.json', '.gemini/antigravity-cli/settings.json'];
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
