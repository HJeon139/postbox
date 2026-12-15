// The context lookup runs off the turn (#2041, the integrator’s review of PR #2061): the turn ends without waiting for
// it, it runs once per CLI version and model, a failure is remembered, a cited model needs none, and a later turn of
// the same session takes it back from one still running, which gives way at once (the integrator's second review).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { deferred, fakeAgy, groupKill, loads, settle } from './agy-context-fakes.mjs';
import { fakeCtx } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

/** An adapter on the fake agy, and conversations with one agent (one folder) on it. */
function room({ acp, version = '1.5.19', persona = 'gemini-4-neon-medium', reported = persona, onRun, pids = false } = {}) {
  const agy = fakeAgy({ acp, reported, onRun, pids });
  const root = tempDir('pb-agy-context-turn-');
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    version,
    spawnImpl: /** @type {any} */ (agy.spawnImpl),
    env: {},
    ...(pids ? { kill: /** @type {any} */ (groupKill(agy)) } : {}),
  });
  // Run everything with Web: no hook to check, so a turn is its stream alone.
  const conversation = () =>
    fakeCtx({ persona: { handle: 'gem', model: persona, permissionMode: 'bypass', tools: ['web.fetch'], description: '', instructions: '' } });
  const turn = (ctx) => adapter.deliver({}, { kind: 'user', text: 'Keep it short.' }, ctx);
  const rings = (ctx) => ctx.calls.status.filter((s) => Object.hasOwn(s, 'ctx')).map((s) => s.ctx);
  return { agy, adapter, conversation, turn, rings };
}

/** A turn that waited out a lookup’s read or its grace takes 2 s each (agy-context.mjs). One that didn’t can still be slow on a busy computer. */
const WAITED_OUT_MS = 1_500;

test('#2041 the turn ends before a slow context lookup does', async () => {
  const gate = deferred();
  const { agy, conversation, turn } = room({ acp: loads({ gate: gate.promise }) });
  let lookupClosed = false;
  await turn(conversation());
  agy.of('acp')[0]?.child.closed.then(() => {
    lookupClosed = true;
  });
  await settle();
  assert.equal(agy.of('acp').length, 1, 'the lookup started');
  assert.equal(lookupClosed, false, 'the turn didn’t wait for the lookup');
  gate.resolve();
  await agy.of('acp')[0].child.closed;
});

test('#2041 a failed lookup isn’t repeated for the same CLI version and model', async () => {
  const { agy, conversation, turn, rings } = room({ acp: loads({ error: true }) });
  await turn(conversation());
  await agy.of('acp')[0].child.closed;
  await settle();
  const other = conversation();
  await turn(other);
  await settle();
  assert.equal(agy.of('headless').length, 2);
  assert.equal(agy.of('acp').length, 1, 'one lookup for the model, not one per turn');
  assert.deepEqual(rings(other), [null]);
});

test('#2041 a model with a cited window starts no lookup', async () => {
  const { agy, conversation, turn, rings } = room({ persona: 'gemini-4-argon-medium' });
  const ctx = conversation();
  await turn(ctx);
  await settle();
  assert.equal(agy.of('acp').length, 0);
  assert.equal(rings(ctx).at(-1), 1, 'the cited window fills the ring');
});

test('#2041 a later turn of the same session takes it back from its lookup at once, and the window is tried again', async () => {
  let lookupClosed = false;
  /** Whether the lookup had closed as each headless run started. */
  const closedAtRun = [];
  // An ACP that never answers the load and ignores SIGINT: a turn that waited for it would wait out its read and grace.
  const { agy, conversation, turn, rings } = room({
    acp: loads({ gate: new Promise(() => {}) }),
    onRun: () => closedAtRun.push(lookupClosed),
    pids: true,
  });
  const ctx = conversation();
  await turn(ctx);
  assert.equal(agy.of('acp').length, 1, 'the first turn ended while its lookup still ran');
  void agy.of('acp')[0].child.closed.then(() => {
    lookupClosed = true;
  });
  const started = Date.now();
  await turn(ctx);
  assert.ok(Date.now() - started < WAITED_OUT_MS, 'the next turn didn’t wait out the lookup');
  assert.deepEqual(agy.of('acp')[0].child.signals, ['SIGINT', 'SIGKILL'], 'its group got SIGKILL right after SIGINT, no grace');
  assert.deepEqual(closedAtRun, [false, true], 'the lookup was gone before the next run opened the session');
  assert.deepEqual(rings(ctx), [null, null], 'nothing was learned');
  await settle();
  assert.equal(agy.of('acp').length, 2, 'a lookup that gave way isn’t remembered as a failure: the next turn tries again');
  groupKill(agy)(-agy.of('acp')[1].child.pid, 'SIGKILL');
  await agy.of('acp')[1].child.closed;
});

test('#2041 a turn arriving while an answered lookup’s agy is slow to exit doesn’t wait out its grace, and keeps the window', async () => {
  // ACP answers the load, then ignores SIGINT, so its graceful stop would hold the session for the 2 s grace.
  const { agy, conversation, turn, rings } = room({ acp: loads(), pids: true });
  const ctx = conversation();
  await turn(ctx);
  await settle(20);
  assert.deepEqual(agy.of('acp')[0].child.signals, ['SIGINT'], 'the lookup answered and is being stopped gracefully');
  const started = Date.now();
  await turn(ctx);
  assert.ok(Date.now() - started < WAITED_OUT_MS, 'the next turn didn’t wait out the grace');
  assert.deepEqual(agy.of('acp')[0].child.signals, ['SIGINT', 'SIGINT', 'SIGKILL'], 'its group got SIGKILL as the turn took it back');
  assert.equal(rings(ctx).at(-1), 1, 'the window it had found is kept and fills the next turn’s ring');
  assert.equal(agy.of('acp').length, 1);
});

test('#2041 a failed lookup whose agy is slow to exit is still remembered when a turn takes the session back', async () => {
  // ACP fails the load, then ignores SIGINT, so the next turn of the session arrives while it exits.
  const { agy, conversation, turn } = room({ acp: loads({ error: true }), pids: true });
  const ctx = conversation();
  await turn(ctx);
  await settle(20);
  assert.deepEqual(agy.of('acp')[0].child.signals, ['SIGINT'], 'the lookup failed and is being stopped gracefully');
  await turn(ctx);
  await settle();
  await turn(conversation());
  await settle();
  assert.equal(agy.of('acp').length, 1, 'the failure was known before the turn took the session back, so it isn’t tried again');
});

test('#2041 a turn of another session doesn’t wait for a lookup', async () => {
  const gate = deferred();
  const { agy, conversation, turn } = room({ acp: loads({ gate: gate.promise }) });
  await turn(conversation());
  let lookupClosed = false;
  agy.of('acp')[0]?.child.closed.then(() => {
    lookupClosed = true;
  });
  await turn(conversation());
  assert.equal(agy.of('headless').length, 2);
  assert.equal(lookupClosed, false, 'the other conversation’s turn ran while the lookup was still reading');
  assert.equal(agy.of('acp').length, 1, 'the model’s lookup already running, the other conversation started none');
  gate.resolve();
  await agy.of('acp')[0].child.closed;
});

test('#2041 a new CLI version looks the window up again', async () => {
  const { agy, adapter, conversation, turn, rings } = room();
  await turn(conversation());
  await agy.of('acp')[0].child.closed;
  await settle();
  adapter.version = '1.5.20';
  const other = conversation();
  await turn(other);
  await settle();
  assert.deepEqual(rings(other), [null], 'a window learned on 1.5.19 isn’t used for 1.5.20');
  assert.equal(agy.of('acp').length, 2);
  await agy.of('acp')[1].child.closed;
});

test('#2041 the lookup starts after Postbox’s plugin is removed', async () => {
  const { agy, conversation, turn } = room();
  await turn(conversation());
  await agy.of('acp')[0]?.child.closed;
  assert.equal(agy.of('headless')[0].plugin, true, 'the turn ran with the plugin');
  assert.equal(agy.of('acp')[0]?.plugin, false, 'the lookup didn’t');
});

test('#2041 an older agy runs the turn without starting ACP', async () => {
  const { agy, conversation, turn, rings } = room({ version: '1.5.18' });
  const ctx = conversation();
  await turn(ctx);
  await settle();
  assert.equal(agy.of('acp').length, 0);
  assert.deepEqual(rings(ctx), [null]);
});
