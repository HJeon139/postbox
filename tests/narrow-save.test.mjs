// #2156 (server/narrow-save.mjs; designs/architecture/background-processes.md, “A narrowed grant asks the person
// first”, the owner’s decision of 10 December 2026, UTC): a save that narrows what a running Claude Code process may do
// is refused, naming the work it would stop, until the person confirms; confirmed, it saves and stops the process; a
// save that only widens, or one with no process running work, goes through with nothing asked. Through the normal turn
// path with background-done (tests/fixtures/claude-code/, 2.1.296) held after its first result (line 33), its job running.

import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { updatePersonaGuarded } from '../server/narrow-save.mjs';
import * as arrange from './arrange.mjs';
import { room, until } from './live-process-room.mjs';

/** @param {any} [patch] the session as its process starts */
async function between(patch = null) {
  const r = room(['background-done', 'block'], { pauseAfter: 33, resume: new Promise(() => {}) });
  // It runs everything: Auto, the other mode a persona can have, allows less (permission-modes.mjs).
  r.rt.updatePersona(r.persona.id, { permissionMode: 'bypass' });
  if (patch) r.store.emit('session.patch', { id: r.se.id, patch });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  return r;
}

const refused = (/** @type {() => unknown} */ save) => {
  try {
    save();
  } catch (e) {
    return /** @type {any} */ (e);
  }
  return null;
};

test('#2156 a persona save that narrows asks first, naming the work, and changes nothing until confirmed', { timeout: 15_000 }, async () => {
  const { rt, persona, killed } = await between();
  const before = rt.s.personas[persona.id].permissionMode;
  const e = refused(() => updatePersonaGuarded(rt, persona.id, { permissionMode: 'auto' }));
  assert.equal(e?.code, 'narrows');
  assert.equal(e?.status, 409);
  assert.match(e.userMessage, /^Saving this stops @coder’s running work in ‘T’: /);
  assert.equal(rt.s.personas[persona.id].permissionMode, before, 'not saved');
  assert.equal(killed.length, 0, 'nothing stopped');
});

test('#2156 confirmed, the save goes through and the process ends as Stop ends it', { timeout: 15_000 }, async () => {
  const { rt, se, persona, killed } = await between();
  updatePersonaGuarded(rt, persona.id, { permissionMode: 'auto', confirmStop: true });
  assert.equal(rt.store.pending.persona(persona.id).permissionMode, 'auto', 'saved');
  assert.equal(rt.running.executionOf(se.id)?.retiring ?? true, true, 'its token is refused from the save');
  await until(() => killed.length > 0, 'the process got Stop’s signal');
});

test('#2156 a save that changes no grant asks nothing and stops nothing', { timeout: 15_000 }, async () => {
  const { rt, persona, killed } = await between();
  assert.doesNotThrow(() => updatePersonaGuarded(rt, persona.id, { description: 'Builds things.' }), 'no grant changed');
  assert.equal(killed.length, 0);
});

test('#2156 with no process running work, a narrowing save asks nothing', { timeout: 15_000 }, async () => {
  const r = room(['block']);
  r.rt.updatePersona(r.persona.id, { permissionMode: 'bypass' });
  assert.doesNotThrow(() => updatePersonaGuarded(r.rt, r.persona.id, { permissionMode: 'auto' }));
  assert.equal(r.rt.store.pending.persona(r.persona.id).permissionMode, 'auto');
});

test('#2156 removing a conversation’s allow rule or a folder its process started with asks first too', { timeout: 15_000 }, async () => {
  const { rt, se, killed } = await between({ rules: { allow: ['Bash(ls)'], ask: [], deny: [] }, addDirs: [tmpdir()] });
  const rule = await rt
    .changePermissionRule({ sessionId: se.id, behavior: 'allow', rule: 'Bash(ls)', where: 'conversation', remove: true })
    .catch((/** @type {any} */ e) => e);
  assert.equal(rule?.code, 'narrows', 'the rule');
  const folder = await rt.changePermissionFolder({ sessionId: se.id, path: tmpdir(), remove: true }).catch((/** @type {any} */ e) => e);
  assert.equal(folder?.code, 'narrows', 'the folder');
  assert.deepEqual(rt.store.pending.session(se.id).rules.allow, ['Bash(ls)'], 'neither saved');
  assert.equal(killed.length, 0);
});

test('#2156 after a first turn with a rule allowed once, a save that changes no grant asks nothing (its own rule isn’t compared)', {
  timeout: 15_000,
}, async () => {
  const { rt, persona, killed } = await between({ allowOnce: ['Bash(ls)'] });
  assert.doesNotThrow(() => updatePersonaGuarded(rt, persona.id, { description: 'Builds things.' }));
  assert.equal(killed.length, 0);
});

test('#2156 confirmed, every session the save narrows is stopped, its jobs stopped rather than kept, and the message names each conversation', {
  timeout: 15_000,
}, async () => {
  const { rt, se, persona } = await between();
  const keeps = /** @type {any[]} */ ([]);
  const first = /** @type {any} */ (rt.running.executionOf(se.id));
  const stop = first.control.stop;
  first.control.stop = (/** @type {any[]} */ keep) => {
    keeps.push(keep);
    return stop(keep);
  };
  // A second conversation where the same agent’s process runs on too, stood in for as the adapter would give it.
  const t2 = rt.createThread({ projectId: 'p1', title: 'Second', personaIds: [persona.id] });
  const se2 = arrange.sessionsIn(rt, t2.id)[0];
  const second = rt.running.openExecution(se2.id);
  second.outlived = true;
  Object.assign(second.control, {
    grant: () => ({
      now: ['--permission-mode', 'bypassPermissions'],
      next: [
        ['--permission-mode', 'bypassPermissions'],
        ['--permission-mode', 'auto'],
      ],
    }), // before the save, and after
    stop: (/** @type {any[]} */ keep) => keeps.push(keep),
  });
  const e = refused(() => updatePersonaGuarded(rt, persona.id, { permissionMode: 'auto' }));
  assert.match(e?.userMessage ?? '', /in ‘T’.*; and @coder’s running work in ‘Second’/);
  updatePersonaGuarded(rt, persona.id, { permissionMode: 'auto', confirmStop: true });
  assert.deepEqual(keeps, [[], []], 'both stopped, keeping no job');
});

test('#2156 an invalid save fails as it would, before anything is asked', { timeout: 15_000 }, async () => {
  const { rt, persona } = await between();
  const e = refused(() => updatePersonaGuarded(rt, persona.id, { permissionMode: 'auto', effort: 'enormous' }));
  assert.equal(e?.status, 422, e?.message);
});

test('#2156 after a first turn with an attached file, a save that changes no grant asks nothing, through the turn path', { timeout: 15_000 }, async () => {
  const r = room(['background-done', 'block'], { pauseAfter: 33, resume: new Promise(() => {}) });
  r.rt.updatePersona(r.persona.id, { permissionMode: 'bypass' });
  r.rt.assets.attachmentPath = () => '/tmp/notes.txt';
  r.rt.turnService.run(r.se.id, {
    kind: 'user',
    text: 'Read the notes, then run the job in the background.',
    attachments: [{ kind: 'file', name: 'notes.txt' }],
  });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  assert.ok(r.spawned[0].args.includes('Read(//tmp/notes.txt)'), 'the first turn had the file’s rule');
  assert.doesNotThrow(() => updatePersonaGuarded(r.rt, r.persona.id, { description: 'Builds things.' }));
  assert.equal(r.killed.length, 0);
});
