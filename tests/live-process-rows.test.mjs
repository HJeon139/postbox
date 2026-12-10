// #1975, slice 2, part 2a: the readers of the live-turn map that act on a process outliving its turn
// (designs/508/1975-live-process.md, “Every reader of the live-turn map, between turns”): erasing a conversation, the
// agent’s removal, placement’s mid-turn port and the work archive’s hot turns. Each runs between turns, with the first
// process held after line 33 of background-done (2.1.296): past its first result, before its job’s end.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitingOnProcess } from '../server/live-process.mjs';
import { callerOf } from '../server/mcp-caller.mjs';
import { eraseThreads } from '../server/thread-erase.mjs';
import { room, sleep, until } from './live-process-room.mjs';

/** A room whose first turn has ended at its result while its process runs its job on, held there until `go`. */
async function betweenTurns() {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room(['background-done', 'block'], { pauseAfter: 33, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  assert.equal(r.rt.turns.has(r.se.id), false, 'no turn runs');
  return { ...r, go };
}

test('#1975 erasing a conversation’s threads stops a process that outlived its turn, as it stops a running turn', { timeout: 15_000 }, async () => {
  // Called directly: deleting a conversation or its last agent stops each session first, so this is the erase’s own stop.
  const { rt, t, se, killed } = await betweenTurns();
  eraseThreads(rt, [t.id], 'Its conversation was deleted.');
  await until(() => killed.length > 0, 'the process got its signal');
  await until(() => rt.running.executionOf(se.id) === undefined, 'and it exited');
});

test('#1975 removing the agent waits for its live process’s exit before its backends forget it', { timeout: 15_000 }, async () => {
  const { rt, se, persona, children, killed } = await betweenTurns();
  // The process’s exit is held back until `exit`, so the removal’s wait shows.
  const child = children[0];
  const emit = child.emit.bind(child);
  let exit = () => {};
  const exits = new Promise((r) => {
    exit = () => r(undefined);
  });
  child.emit = (/** @type {string} */ event, /** @type {any[]} */ ...args) => {
    if (event !== 'exit' && event !== 'close') return emit(event, ...args);
    void exits.then(() => emit(event, ...args));
    return true;
  };
  let forgotten = false;
  void rt.deletePersona(persona.id).forgotten.then(() => {
    forgotten = true;
  });
  await until(() => killed.length > 0, 'the removal stopped the process');
  await sleep(30);
  assert.equal(forgotten, false, 'not forgotten while the process still runs');
  exit();
  await until(() => forgotten, 'forgotten once it exited');
  assert.equal(rt.running.executionOf(se.id), undefined);
});

test('#1975 placement counts a process that outlived its turn as mid-turn, so the agent isn’t moved under it', { timeout: 15_000 }, async () => {
  const { rt, se, go } = await betweenTurns();
  assert.equal(rt.running.midTurn(se.id), true);
  go();
  await until(() => rt.running.executionOf(se.id) === undefined, 'the process exited');
  assert.equal(rt.running.midTurn(se.id), false);
});

test('#1975 the work archive keeps a turn hot while a job it started runs on after the turn ended', { timeout: 15_000 }, async () => {
  const { rt, store, se, go } = await betweenTurns();
  const job = store.state.sessions[se.id].jobs?.find((/** @type {any} */ j) => j.state === 'running');
  assert.ok(job?.turnId, 'the job is recorded as running, with its turn');
  assert.equal(job.kept, undefined, 'not a job kept after a Stop');
  assert.ok(rt.work.archive.running().has(job.turnId), 'its turn stays hot');
  go();
  await until(() => rt.running.executionOf(se.id) === undefined, 'the process exited');
  assert.equal(rt.work.archive.running().has(job.turnId), false, 'and cools once its job ended');
});

test('#1975 at the limit the process’s token is refused at once, before it exits', { timeout: 15_000 }, async () => {
  // monitor held after its first result (line 80), its Monitor listed, which gets no shell exemption; a 100 ms limit.
  const env = process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
  process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '100';
  try {
    const { rt, t, se, children, killed } = room(['monitor', 'block'], { pauseAfter: 80, resume: new Promise(() => {}) });
    rt.sendMessage(t.id, { text: '@coder watch the build' });
    await until(() => children.length === 1 && rt.running.executionOf(se.id) !== undefined, 'the process started');
    const token = /** @type {any} */ (rt.running.executionOf(se.id)).token;
    // Its exit is held back, so the refusal shows before it.
    const child = children[0];
    const emit = child.emit.bind(child);
    child.emit = (/** @type {string} */ event, /** @type {any[]} */ ...args) => (event === 'exit' || event === 'close' ? true : emit(event, ...args));
    await until(() => killed.length > 0, 'the limit ended the process');
    assert.ok(rt.running.executionOf(se.id), 'it hasn’t exited');
    assert.equal(callerOf(rt, se.id, token), null, 'its token is refused from the limit’s decision');
  } finally {
    if (env === undefined) delete process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
    else process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = env;
  }
});

test('#1975 a retiring process’s init opens no turn: a dying CLI starts nothing in Postbox', { timeout: 15_000 }, async () => {
  const { rt, se, go } = await betweenTurns();
  const begun = /** @type {any[]} */ ([]);
  const begin = rt.running.begin.bind(rt.running);
  rt.running.begin = (/** @type {any} */ turn) => {
    begun.push(turn);
    return begin(turn);
  };
  rt.running.retire(se.id);
  go(); // the job ends, and the CLI starts its report turn (init at line 36)
  await until(() => rt.running.executionOf(se.id) === undefined, 'the process exited');
  assert.deepEqual(begun, [], 'no turn opened from its init');
});

test('#1975 a retiring process isn’t shown as waiting on background work', { timeout: 15_000 }, async () => {
  const { rt, se } = await betweenTurns();
  const execution = /** @type {any} */ (rt.running.executionOf(se.id));
  rt.running.retire(se.id);
  rt.sessions.update(se.id, { state: 'idle', background: false, currentStep: '' });
  waitingOnProcess(rt, se.id, execution);
  assert.equal(rt.store.pending.session(se.id)?.state, 'idle', 'it’s being ended, not waited on');
});

test('#1975 a message that waited in the inbox while the process ran on starts its turn at the exit', { timeout: 15_000 }, async () => {
  const { rt, t, se, spawned, go } = await betweenTurns();
  // Being ended, the process keeps the session busy (Running.busy): an idle one would take the message in (2b).
  rt.running.retire(se.id);
  rt.sendMessage(t.id, { text: '@coder and then this' });
  await sleep(30);
  assert.ok(
    rt.delivery.inbox(se.id).some((/** @type {any} */ e) => e.state === 'waiting'),
    'it waits in the inbox, the session busy',
  );
  go(); // the job ends, and the process exits with nothing held behind it
  await until(() => spawned.length === 2, 'the waiting message started its turn, in a process of its own');
});
