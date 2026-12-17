// A command that ends after the Codex turn that started it (#2412), from one recorded so (tests/fixtures/codex-app-server/
// late-command.jsonl). A temporary agent started to run it waits for it and gets its end; any other agent’s turn ends as
// before. On a host, the daemon doesn’t stop Codex under it.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { checkStalls } from '../server/remote/turns-stalls.mjs';
import { QUIET } from '../shared/limits.mjs';
import { TURN_FILES } from '../shared/remote-protocol.mjs';
import { CODEX_ROOT, fakeAppServer } from './codex-fixture.mjs';
import { fakeClock, makeBroker, makeHome } from './remote-broker-fixtures.mjs';

const LINES = readFileSync(new URL('fixtures/codex-app-server/late-command.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n');
const END = LINES.findIndex((l) => l.includes('"turn/completed"'));
const [TURN, AFTER] = [LINES.slice(0, END + 1), LINES.slice(END + 1)];
/** Waits for the turn to be held, however busy the computer is: a fake clock moved on before that would never end it. @param {any} t */
async function held(t) {
  while (t.got.step !== 'Waiting for its command to end') await new Promise((done) => setImmediate(done));
}

/** Runs a turn that Codex ends with its command running. waits: whether its agent waits for it. @param {{ waits: boolean }} o */
function turn({ waits }) {
  /** @type {any} */
  let server;
  const spawnImpl = () =>
    (server = fakeAppServer([], {
      hold: true,
      beforeStarted: (/** @type {any} */ child, /** @type {() => void} */ answer) => {
        answer();
        for (const l of TURN) child.stdout.write(`${l}\n`);
      },
    }));
  const got = { late: /** @type {any[]} */ ([]), steps: new Map(), over: false, text: '', step: '', waits: false };
  const stop = new AbortController();
  const ctx = {
    persona: { handle: 'gpt', model: 'auto', permissionMode: 'auto' },
    project: { folder: `${CODEX_ROOT}/project` },
    handles: ['gpt'],
    state: {},
    signal: stop.signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=s1',
    text: (/** @type {string} */ t) => (got.text += t),
    activity: (/** @type {any} */ a) => got.steps.set(a.id, { ...got.steps.get(a.id), ...a }),
    status: (/** @type {any} */ s) => (got.step = s.currentStep ?? got.step),
    saveState: () => {},
    checkpoint: () => {},
    pathOf: () => null,
    ...(waits ? { lateCommands: { waits: () => (got.waits = true), ended: (/** @type {any} */ c) => got.late.push(c) } } : {}),
  };
  const run = new CodexAdapter({ workRoot: CODEX_ROOT, spawnImpl, kill: () => true, listProcesses: async () => [] })
    .deliver({}, { kind: 'user', text: 'Run it' }, ctx)
    .then(() => (got.over = true));
  return { got, stop, run, send: (/** @type {string[]} */ lines) => server.stdout.write(`${lines.join('\n')}\n`) };
}

test('#2412 a turn that waits ends once its command has, and hands over its exit code and output', async () => {
  const t = turn({ waits: true });
  await held(t);
  assert.equal(t.got.over, false, 'it waits');
  assert.equal(t.got.steps.get('exec-1').state, 'running', 'and the command still shows as running');
  assert.equal(t.got.step, 'Waiting for its command to end');
  assert.equal(t.got.waits, true, 'and the runtime knows');
  t.send(AFTER);
  await t.run;
  assert.deepEqual(t.got.late, [{ id: 'exec-1', command: 'sleep 40; echo MARK-END; exit 3', exitCode: 3, output: 'MARK-END\n' }]);
  assert.equal(t.got.steps.get('exec-1').state, 'failed');
  assert.match(t.got.text, /still running/);
});

test('#2412 any other agent’s turn ends at once, as before', async () => {
  const t = turn({ waits: false });
  await t.run;
  assert.equal(t.got.over, true);
});

test('#2412 a Stop while it waits ends it at once, with nothing handed over', async () => {
  const t = turn({ waits: true });
  await held(t);
  t.stop.abort(new Error('Stopped'));
  await t.run;
  assert.deepEqual(t.got.late, []);
});

test('#2412 a command that never ends is let go after a while, and its agent is told it was stopped', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const t = turn({ waits: true });
    await held(t);
    mock.timers.tick(QUIET.backgroundMax);
    assert.deepEqual(t.got.late, [{ id: 'exec-1', command: 'sleep 40; echo MARK-END; exit 3', stopped: true }]);
    mock.timers.reset();
    await t.run;
  } finally {
    mock.timers.reset();
  }
});

test('#2412 a host’s daemon leaves Codex running until the command has ended, or for the same while', async () => {
  for (const ends of [true, false]) {
    const h = makeHome();
    const clock = fakeClock();
    try {
      h.turn('cx', { harness: 'codex', stdin: 'held' });
      /** @type {string[]} */
      const completed = [];
      const k = makeBroker(h, { now: clock.now, timers: clock.timers, codexPollMs: 1000, codexCompleted: (/** @type {string} */ id) => completed.push(id) });
      const out = h.p.turn('cx', TURN_FILES.out);
      writeFileSync(out, `${TURN.join('\n')}\n`);
      await k.b.started('cx');
      await clock.tick(5000);
      assert.deepEqual(completed, []);
      if (ends) {
        await appendFile(out, `${AFTER.join('\n')}\n`);
        await clock.tick(1000);
      } else for (let i = 0; i <= QUIET.backgroundMax / 60_000 + 1; i++) await clock.tick(60_000);
      assert.deepEqual(completed, ['cx']);
    } finally {
      await h.done();
    }
  }
});

test('#2412 a host turn held open for a silent command isn’t stopped as hung, and any other quiet one still is', () => {
  for (const waitsForCommand of [true, false]) {
    const stopped = /** @type {any[]} */ ([]);
    const live = {
      rt: { waitsForCommand, steps: [] },
      current: 'cx',
      link: { connected: true },
      hostId: 'h',
      sessionId: 's1',
      lastEvent: 0,
      work: 'model-checks',
    };
    const rt = { s: { hosts: {} }, permissionWaits: new Map(), stop: (/** @type {string} */ id) => stopped.push(id) };
    checkStalls(/** @type {any} */ ({ now: () => 60 * 60_000, live: new Map([['s1', live]]), rt }));
    assert.deepEqual(stopped, waitsForCommand ? [] : ['s1']);
  }
});
