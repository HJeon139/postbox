// #2156’s narrowing check, found in the integrator’s review of #2173. A save that narrows a Claude Code process’s grant
// asks while its first turn runs with work listed, and not with none. It compares the grant before the save with the
// grant after it, so a later save that changes no grant asks nothing, even while the process runs on a grant an earlier
// save narrowed. It skips a process being ended, and names an owed report as work. Through the turn path, with
// background-done (2.1.296): its first turn starts a job (its tool result at line 22) and ends at 32, the job ending at
// 34.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updatePersonaGuarded } from '../server/narrow-save.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, until } from './live-process-room.mjs';

/** The room, its first turn held after `line`. @param {number} line @param {any} [stream] */
async function heldAt(line, stream = 'background-done') {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([stream, 'block'], { pauseAfter: line, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0]?.paused === true, `held after line ${line}`);
  return { ...r, go };
}

const NARROW = { mcpOff: ['github'] }; // an MCP server turned off: a narrower grant (claude-grant.mjs)
const narrowing = (/** @type {any} */ e) => e?.code === 'narrows';

test('#2173 a narrowing save while the first turn runs with a job listed asks, naming the job', { timeout: 15_000 }, async () => {
  const r = await heldAt(23); // the job’s tool result (22): it runs, and the first turn hasn’t ended
  assert.equal(r.rt.running.executionOf(r.se.id)?.outlived, false, 'still the first turn');
  assert.throws(
    () => updatePersonaGuarded(r.rt, r.se.personaId, NARROW),
    (e) => narrowing(e) && /its reply in progress, Run sleep then echo marker/.test(e.message),
    'it names the reply Stop would end too, and the job',
  );
  assert.deepEqual(r.store.state.personas[r.se.personaId].mcpOff ?? [], [], 'nothing saved');
  r.go();
});

test('#2173 a narrowing save while the first turn runs with nothing listed saves, as a running turn keeps its settings', { timeout: 15_000 }, async () => {
  const r = await heldAt(12);
  assert.doesNotThrow(() => updatePersonaGuarded(r.rt, r.se.personaId, NARROW));
  assert.deepEqual(r.store.state.personas[r.se.personaId].mcpOff, ['github']);
  r.go();
});

test('#2173 after a narrowing saved during the first turn, the process doesn’t run on under its old grant: stdin closes at the result', {
  timeout: 15_000,
}, async () => {
  const r = await heldAt(12);
  updatePersonaGuarded(r.rt, r.se.personaId, NARROW); // saved: nothing was listed yet, so nothing was asked
  r.go(); // the job starts (22), and the first turn’s result comes (32) with it listed
  await until(() => r.spawned[0].closedAfter >= 0, 'stdin closed');
  assert.equal(r.spawned[0].closedAfter, 32, 'at the first result, as on main, though a job was listed');
  assert.notEqual(r.rt.running.executionOf(r.se.id)?.outlived, true, 'it never ran on as a live process');
});

test('#2173 a save that widens, then one that narrows back to the grant the process started with, asks neither time', { timeout: 15_000 }, async () => {
  const r = await heldAt(33); // the process runs on past its first turn (32), started on Auto, with its job running
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true, 'between turns');
  assert.doesNotThrow(() => updatePersonaGuarded(r.rt, r.se.personaId, { permissionMode: 'bypass' }), 'widening asks nothing');
  assert.doesNotThrow(
    () => updatePersonaGuarded(r.rt, r.se.personaId, { permissionMode: 'auto' }),
    'back to Auto narrows the setting, but not past what the process already runs with',
  );
  assert.equal(r.store.state.personas[r.se.personaId].permissionMode, 'auto');
  r.go();
});

test('#2173 a process Postbox is already ending isn’t asked about again', { timeout: 15_000 }, async () => {
  const r = await heldAt(23);
  r.rt.running.retire(r.se.id);
  assert.doesNotThrow(() => updatePersonaGuarded(r.rt, r.se.personaId, NARROW));
});

test('#2173 a process held open only by a report owed names it as work', { timeout: 15_000 }, async () => {
  // scenarioa-prime’s first turn (to 12), then its job’s end (20 to 22), held before the report’s init (23).
  const events = fixture('delivery-routes/scenarioa-prime-framing1-plain-postresult');
  const r = await heldAt(15, [...events.slice(0, 12), ...events.slice(19)]);
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true, 'between turns');
  assert.throws(
    () => updatePersonaGuarded(r.rt, r.se.personaId, NARROW),
    (e) => narrowing(e) && /a report of finished work/.test(e.message),
  );
  r.go();
});

// Found in the integrator’s review of #2173: a save that changes no grant, while the process runs on a grant an earlier
// save already narrowed. The fixture pauses once, so the earlier save is stored directly, as that silent save left it.
test('#2173 with a narrower setting already saved, a save that changes no grant asks nothing, and a further narrowing still asks', {
  timeout: 15_000,
}, async () => {
  const r = await heldAt(23); // the first turn runs, its job listed
  r.rt.updatePersona(r.se.personaId, NARROW);
  assert.doesNotThrow(() => updatePersonaGuarded(r.rt, r.se.personaId, { description: 'Builds things.' }), 'a description narrows nothing');
  assert.equal(r.store.state.personas[r.se.personaId].description, 'Builds things.');
  assert.throws(() => updatePersonaGuarded(r.rt, r.se.personaId, { mcpOff: ['github', 'linear'] }), narrowing, 'one more server off still asks');
  r.go();
});

// The save is compared as it will be stored (Personas.checked): a retired mode is stored as Auto, the mode the process
// started on, so it narrows nothing (P3 of the same review).
test('#2173 a save of a retired mode, stored as Auto, asks nothing of a process started on Auto', { timeout: 15_000 }, async () => {
  const r = await heldAt(23);
  assert.doesNotThrow(() => updatePersonaGuarded(r.rt, r.se.personaId, { permissionMode: 'ask' }));
  assert.equal(r.store.state.personas[r.se.personaId].permissionMode, 'auto');
  r.go();
});
