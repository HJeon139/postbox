// #1975, slice 2, part 2a (designs/508/1975-live-process.md): a Claude Code turn ends at its `result` while its process
// runs on with background work (server/adapters/claude-live.mjs), and each turn the CLI starts itself is a turn of its
// own from its `init`. Played from recorded streams (tests/fixtures/claude-code/, 2.1.296) through the adapter, with
// the runtime’s hooks (ctx.live) stood in for.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { fakeCtx, fixture, lineSpawn } from './claude-stdin-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A first turn whose context has the runtime’s hooks, recording what the adapter tells them, in order. */
function liveRun(/** @type {string} */ name) {
  const lines = fixture(name);
  const { spawnImpl, run } = lineSpawn(lines);
  const ctx = /** @type {any} */ (fakeCtx());
  /** @type {any[]} */
  const jobs = [];
  ctx.job = (/** @type {any} */ j) => jobs.push(j);
  /** @type {string[]} */
  const log = [];
  /** @type {any[]} */
  const opened = [];
  let gone = () => {};
  const exited = new Promise((r) => {
    gone = () => r(undefined);
  });
  ctx.live = {
    retiring: () => ctx.retired === true,
    outlives: () => log.push('outlives'),
    control: (/** @type {any} */ c) => {
      log.push('control');
      ctx.controls = c;
    },
    open: () => {
      const turn = { ctx: /** @type {any} */ (fakeCtx()), jobs: /** @type {any[]} */ ([]), settled: /** @type {any[]} */ ([]) };
      turn.ctx.job = (/** @type {any} */ j) => turn.jobs.push(j);
      opened.push(turn);
      log.push(`open ${opened.length}`);
      const settle = (/** @type {any} */ err) => {
        turn.settled.push(err);
        log.push(`settle ${opened.length} ${err ? 'error' : 'ok'}`);
      };
      return { ctx: turn.ctx, settle };
    },
    exited: () => {
      log.push('exited');
      gone();
    },
  };
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-live-work-'), spawnImpl });
  const first = adapter.deliver({}, { kind: 'user', text: 'Run it in the background.' }, ctx).then(() => log.push('first ended'));
  return { lines, run, log, opened, first, exited, ctx, jobs };
}

test('#1975 a turn whose result comes with a job still listed ends at that result, and the job’s end is a turn of its own', { timeout: 10_000 }, async () => {
  const { lines, log, opened, first, exited, ctx, jobs } = liveRun('background-done');
  await first;
  await exited;
  assert.deepEqual(log, ['control', 'outlives', 'control', 'first ended', 'open 1', 'settle 1 ok', 'exited']);
  assert.equal(opened.length, 1, 'one turn the CLI started, for the job’s end (its init at line 36)');
  assert.deepEqual(opened[0].settled, [null], 'settled once, as finished');
  // The job’s notification came between turns (line 34). The job is the first turn’s, which started it: its end
  // reaches that turn’s record, which is taken after the turn ends.
  const done = lines.find((e) => e.subtype === 'task_notification');
  assert.ok(
    jobs.some((j) => j.id === done.task_id && j.state === 'done'),
    'the job’s end, recorded on the turn that started it',
  );
  assert.ok(!opened[0].jobs.some((j) => j.id === done.task_id && j.state), 'and not again by the turn after it');
  assert.equal(typeof ctx.controls?.stop, 'function', 'Stop reaches the process with no turn running');
  assert.equal(typeof ctx.controls?.stopJob, 'function', 'and so does a job’s own Stop');
});

test('#1975 a Monitor’s events each start a turn of their own, each settled once, and the process’s exit comes last', { timeout: 10_000 }, async () => {
  const { lines, log, opened, first, exited } = liveRun('monitor');
  await first;
  await exited;
  const inits = lines.filter((e) => e.type === 'system' && e.subtype === 'init').length;
  assert.equal(opened.length, inits - 1, 'every init after the first turn’s opened one');
  for (const t of opened) assert.deepEqual(t.settled, [null]);
  assert.equal(log.indexOf('first ended') < log.indexOf('open 1'), true, 'the first turn ended before the CLI’s own began');
  assert.equal(log.at(-1), 'exited');
  assert.equal(log.filter((l) => l === 'exited').length, 1);
});

test('#1975 with no runtime hooks (another backend’s runtime, or a host), the turn still ends at the process’s exit', { timeout: 10_000 }, async () => {
  const { spawnImpl, run } = lineSpawn(fixture('background-done'));
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-live-work-'), spawnImpl });
  await adapter.deliver({}, { kind: 'user', text: 'Run it in the background.' }, fakeCtx());
  assert.ok(run.closedAfter > 0, 'it ran to the close');
});

test('#1975 a turn with nothing running at its result ends at the process’s exit, as on main, and the process doesn’t outlive it', {
  timeout: 10_000,
}, async () => {
  const { log, first, opened } = liveRun('block');
  await first;
  assert.deepEqual(
    log,
    ['control', 'first ended'],
    'the grant check’s control at the spawn (#2173), then no outlives, no turn of the CLI’s own, and the run’s own end, not the hooks’',
  );
  assert.equal(opened.length, 0);
});

test('#1975 a result the CLI sends once Postbox is ending the process doesn’t end its turn as done: the exit settles it', { timeout: 10_000 }, async () => {
  const { log, first, opened, ctx } = liveRun('background-done');
  ctx.retired = true; // Stop or the limit decided to end it, before its result (line 32)
  await first;
  assert.deepEqual(
    log,
    ['control', 'first ended'],
    'the grant check’s control at the spawn, then no outliving and no “Waiting on background work”: the run’s own end at the exit',
  );
  assert.equal(opened.length, 0, 'and its report turn’s init opens nothing');
});
