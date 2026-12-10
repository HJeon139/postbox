// #1975, slice 2, part 2b-iii (designs/508/1975-live-process.md, “Which message enters a live process”; #2119): while
// an agent’s Claude Code process still runs its work past its turn, a changed model or effort waits for that process
// to exit. Its facts say what’s next, worded by what changed, and raise no “not the model you set” for it; a turn that
// answered with another model than the process started with still does.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endLiveProcess } from '../server/live-stop.mjs';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { chipEffort, chipModel, factsText, reportedStale, runsWith } from '../shared/agent-facts.mjs';
import * as arrange from './arrange.mjs';
import { room, until } from './live-process-room.mjs';

const ran = { lastModel: 'claude-opus-5-5', lastEffort: 'medium', liveProcess: { model: 'claude-opus-5-5', effort: 'medium' } };
const facts = (/** @type {any} */ se, /** @type {any} */ persona) => /** @type {any} */ (runsWith(se, { backend: 'claude-code', ...persona }, {}));

test('#1975 a model change that waits for the running process is the next one’s, not “not the model you set”', () => {
  const f = facts(ran, { model: 'claude-sonnet-5-5', effort: 'medium' });
  assert.deepEqual([f.modelDiffers, f.nextModel, f.nextEffort], [false, true, false]);
  assert.equal(chipModel(f), 'Opus 5.5, Sonnet 5.5 next');
  assert.match(factsText(f), / · new model from the next process, after its running work: claude-sonnet-5-5$/);
  assert.doesNotMatch(factsText(f), /not the model you set/);
});

test('#1975 an effort change alone that waits says so, as effort, not as a new model', () => {
  const f = facts(ran, { model: 'claude-opus-5-5', effort: 'high' });
  assert.deepEqual([f.effortDiffers, f.nextEffort, f.nextModel], [false, true, false]);
  assert.equal(chipEffort(f), 'medium effort, high next');
  assert.match(factsText(f), / · high effort from the next process, after its running work$/);
  assert.doesNotMatch(factsText(f), /new model/);
});

test('#1975 a turn that answered with another model than its process started with is still the alarm (#2119)', () => {
  const f = facts({ ...ran, lastModel: 'claude-sonnet-5-5' }, { model: 'claude-opus-5-5', effort: 'medium' });
  assert.equal(f.modelDiffers, true);
  assert.equal(f.nextModel, false);
  assert.match(factsText(f), /not the model you set/);
});

test('#1975 with no process running on, a changed model reads as it did', () => {
  const f = facts({ lastModel: 'claude-opus-5-5', lastEffort: 'medium' }, { model: 'claude-sonnet-5-5', effort: 'medium' });
  assert.equal(f.modelDiffers, true);
  assert.match(factsText(f), /not the model you set/);
});

test('#1975 through the turn path: the process’s model is kept while it runs on, a change keeps the last model, and the exit forgets both', {
  timeout: 15_000,
}, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const { rt, store, t, se, persona } = room(['background-done', 'block'], { pauseAfter: 33, resume });
  rt.sendMessage(t.id, { text: '@coder run the job in the background' });
  await until(() => store.state.sessions[se.id].liveProcess?.model === 'claude-opus-5-5', 'its process ran on past its turn, with the model it started with');
  arrange.setSession(rt, se.id, { lastModel: 'claude-opus-5-5' });
  rt.updatePersona(persona.id, { model: 'claude-sonnet-5-5' });
  assert.equal(store.state.sessions[se.id].lastModel, 'claude-opus-5-5', 'kept: the old process still runs it');
  go();
  await until(() => rt.running.executionOf(se.id) === undefined, 'the process exited');
  assert.equal(store.state.sessions[se.id].liveProcess, null);
  assert.equal(store.state.sessions[se.id].lastModel ?? null, null, 'forgotten at the exit, as a change forgets it when no process runs');
});

test('#1975 a restart ends what a process ran on with', () => {
  const r = room(['block']);
  arrange.setSession(r.rt, r.se.id, { liveProcess: { model: 'claude-opus-5-5', effort: 'medium' } });
  settleInterrupted(r.rt);
  assert.equal(r.store.state.sessions[r.se.id].liveProcess, null);
});

test('#1975 after a change, a turn that answered with a third model is the alarm, not “next” (#2119)', () => {
  // The process started on Opus, the setting is now Sonnet, and a turn answered with Haiku.
  const f = facts({ ...ran, lastModel: 'claude-haiku-5-5' }, { model: 'claude-sonnet-5-5', effort: 'medium' });
  assert.deepEqual([f.modelDiffers, f.nextModel], [true, false]);
  assert.match(factsText(f), /not the model you set/);
});

test('#1975 after an effort change, a turn that answered at a third effort is the mismatch, not “next”', () => {
  // The process started at medium, the setting is now high, and a turn answered at low.
  const f = facts({ ...ran, lastEffort: 'low' }, { model: 'claude-opus-5-5', effort: 'high' });
  assert.deepEqual([f.effortDiffers, f.nextEffort], [true, false]);
  assert.equal(chipEffort(f), 'low effort, set to high');
});

// Found in the integrator’s review of #2175: the settings sheet saves a model and an effort together.
test('#1975 a model and effort changed together both wait, and the facts say both come from the next process', () => {
  const f = facts(ran, { model: 'claude-sonnet-5-5', effort: 'high' });
  assert.deepEqual([f.nextModel, f.nextEffort, f.modelDiffers, f.effortDiffers], [true, true, false, false]);
  assert.match(factsText(f), / · new model and effort from the next process, after its running work: claude-sonnet-5-5, high effort$/);
});

// Found in the same review: the exit forgets what turns reported by the same rule as a change saved with no process
// running (reportedStale), so an effort change alone keeps the reported effort, which reads against the one set (#1315).
test('#1975 at the exit after an effort change alone, the reported effort is kept, as with no process running', {
  timeout: 15_000,
}, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const { rt, store, t, se, persona } = room(['background-done', 'block'], { pauseAfter: 33, resume });
  rt.sendMessage(t.id, { text: '@coder run the job in the background' });
  await until(() => Boolean(store.state.sessions[se.id].liveProcess), 'its process ran on past its turn');
  const started = store.state.sessions[se.id].liveProcess.effort;
  arrange.setSession(rt, se.id, { lastEffort: started });
  rt.updatePersona(persona.id, { effort: started === 'high' ? 'low' : 'high' });
  go();
  await until(() => rt.running.executionOf(se.id) === undefined, 'the process exited');
  assert.equal(store.state.sessions[se.id].lastEffort, started, 'kept: it reads as the effort the last turn ran at, against the one set');
});

// Found in critic’s review of #2175: a backend changed alone, with the same model and no context window. What turns
// reported is about another backend, so it’s forgotten: by the rule itself, by a save with no process running
// (Sessions.forgetReported), and at the exit of a process that started on the old backend (endLiveProcess).
test('#1975 a backend changed alone makes what turns reported stale, saved with no process running or at its exit', () => {
  const was = { backend: 'claude-code', model: 'claude-opus-5-5', contextWindow: null };
  assert.equal(reportedStale(was, { ...was }), false);
  assert.equal(reportedStale(was, { ...was, backend: 'claude-sdk' }), true);
  // A save with no process running.
  const r = room(['block']);
  const persona = r.store.state.personas[r.se.personaId];
  arrange.setSession(r.rt, r.se.id, { lastModel: 'claude-opus-5-5', lastEffort: 'medium' });
  r.rt.sessions.forgetReported(persona, { ...persona, backend: 'claude-sdk' });
  assert.equal(r.store.state.sessions[r.se.id].lastModel ?? null, null, 'forgotten on the save');
  // At the exit of a process that started on Claude Code, the agent since moved to another backend.
  arrange.setSession(r.rt, r.se.id, {
    lastModel: 'claude-opus-5-5',
    lastEffort: 'medium',
    liveProcess: { ...was, model: persona.model ?? was.model, effort: 'medium' },
  });
  r.store.emit('persona', { ...r.store.state.personas[r.se.personaId], backend: 'claude-sdk' });
  endLiveProcess(r.rt, r.se.id);
  assert.equal(r.store.state.sessions[r.se.id].lastModel ?? null, null, 'forgotten at the exit');
});
