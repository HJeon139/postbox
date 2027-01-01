// A Claude Code process that outlived its first turn (server/adapters/claude-live.mjs) and is then ended by a signal
// during a turn it started itself: that turn fails with the signal, not “exited with code null” (#2532;
// server/adapters/exit-how.mjs). Played from a recorded stream (tests/fixtures/claude-code/background-done.jsonl)
// through the adapter, with the runtime’s hooks (ctx.live) stood in for.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { fakeCtx, fixture, lineSpawn } from './claude-stdin-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

test('#2532: a signal during a later turn of a Claude Code process that stayed open fails that turn with the signal', { timeout: 10_000 }, async () => {
  const lines = fixture('background-done');
  // The process’s second turn starts at its own init; the CLI is held a few lines into it, as one still working.
  const second = lines.findIndex((e, i) => i > 0 && e.type === 'system' && e.subtype === 'init');
  assert.notEqual(second, -1, 'the recording has a turn the CLI started itself');
  const { spawnImpl: play, run } = lineSpawn(lines, { pauseAfter: second + 3, resume: new Promise(() => {}) });
  /** @type {any} */ let child;
  const spawnImpl = (/** @type {string} */ bin, /** @type {string[]} */ args) => {
    child = play(bin, args);
    return child;
  };
  /** @type {any[]} */
  const settled = [];
  let gone = () => {};
  const exited = new Promise((r) => {
    gone = () => r(undefined);
  });
  const ctx = /** @type {any} */ (fakeCtx());
  ctx.job = () => {};
  ctx.live = {
    retiring: () => false,
    outlives: () => {},
    control: () => {},
    open: () => {
      const turn = /** @type {any} */ (fakeCtx());
      turn.job = () => {};
      return { ctx: turn, settle: (/** @type {any} */ err) => settled.push(err) };
    },
    exited: () => gone(),
  };
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-exit-live-'), spawnImpl });
  await adapter.deliver({}, { kind: 'user', text: 'Run it in the background.' }, ctx);
  for (let i = 0; i < 500 && !run.paused; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(run.paused, true, 'the CLI is in its second turn');

  // Killed from outside, as Node reports it: no code, the signal, then the streams close.
  Object.assign(child, { exitCode: null, signalCode: 'SIGKILL' });
  child.stdout.end();
  child.stderr.end();
  child.emit('exit', null, 'SIGKILL');
  child.emit('close', null, 'SIGKILL');
  await exited;

  assert.equal(settled.length, 1, 'the second turn settled once');
  assert.match(settled[0]?.message ?? '', /Claude Code was ended by SIGKILL/);
  assert.doesNotMatch(settled[0].message, /code null|without saying how/);
});
