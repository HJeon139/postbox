// #1975, slice 2, part 2b: an agent whose idle Claude Code process can take a message reads as free, and one whose
// message would wait reads as waiting on background work (waitingOnProcess). Found in critic’s review of #2175: that
// was decided only when a turn ended, so it went stale. It’s read again when the agent’s settings are saved, when a
// report becomes owed or is paid, and when a message starts waiting on the process. On the idle room
// live-admission-room.mjs describes (scenarioa-prime-framing1-plain-postresult, held after its first result).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { idleProcess, RECORDING } from './live-admission-room.mjs';
import { room, sleep, until } from './live-process-room.mjs';

/** How the agent reads: waiting on its process, or free. @param {any} r */
const reads = (r) => {
  const se = r.store.state.sessions[r.se.id];
  return se.state === 'tool' && se.background === true ? 'waiting' : se.state;
};

test('#1975 a saved change that keeps messages out shows the agent waiting, and one undone shows it free again', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  assert.equal(reads(r), 'idle', 'free: a message can enter');
  const model = r.store.state.personas[r.se.personaId].model;
  r.rt.personas.update(r.se.personaId, { model: 'claude-sonnet-5-5' });
  assert.equal(reads(r), 'waiting', 'a new model waits for the exit, so a message would too');
  r.rt.personas.update(r.se.personaId, { model });
  assert.equal(reads(r), 'idle', 'back to the process’s own model: free again');
  r.go();
});

test('#1975 a message that starts waiting on the process shows the agent waiting', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  assert.equal(reads(r), 'idle');
  arrange.setSession(r.rt, r.se.id, { allowOnce: ['Bash(ls)'] }); // a rule allowed once keeps it out (#2156)
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await sleep(20);
  assert.equal(/** @type {any} */ (r.rt.running.executionOf(r.se.id)).held.length, 1);
  assert.equal(reads(r), 'waiting');
  r.go();
});

test('#1975 a report owed between turns shows the agent waiting, until the report’s turn pays it', { timeout: 15_000 }, async () => {
  const recording = fixture(RECORDING);
  let go = () => {};
  const resume = new Promise((done) => {
    go = () => done(undefined);
  });
  // Played through the first result (12), then the job’s end (20 to 22), held before the report’s init (23).
  const r = room([[...recording.slice(0, 12), ...recording.slice(19)], 'block'], { pauseAfter: 15, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the job ended with its report owed');
  assert.equal(reads(r), 'waiting', 'a message would wait for the report’s turn');
  go();
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the report’s turn ran, and the process exited');
});

// A turn the process turned away at the write had no execution of its own: its end reads the live one, so the agent
// reads as waiting on it, the message now held there (turn-run.mjs, P3 of the integrator’s review of #2175).
test('#1975 a turn the process refused at the write leaves the agent waiting on that process', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  const admit = execution.control.admit;
  execution.control.admit = (/** @type {any} */ session, /** @type {any} */ message, /** @type {any} */ ctx) =>
    ctx.live ? null : admit(session, message, ctx);
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await until(() => execution.held.length === 1 && !r.rt.turns.has(r.se.id), 'refused at the write, and held');
  assert.equal(reads(r), 'waiting');
  r.go();
});
