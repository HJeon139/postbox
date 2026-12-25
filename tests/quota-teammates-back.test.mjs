// Whom an out agent’s line wakes, what counts as its work under way, and how it’s said to be back (#2653, the
// Integrator’s review of 3ea71bd10). The line itself is in tests/quota-teammates.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goAgain } from '../server/quota-again.mjs';
import * as arrange from './arrange.mjs';
import { HOUR, linesIn, linesOf, outWithPart, reached, refused, refusedOnCheck, room, secondRoom } from './quota-teammates-fixture.mjs';
import { settle } from './side-threads-fixture.mjs';

test('#2653 an exchange the agent closed with a reaction isn’t work under way, and wakes nobody there', async () => {
  const f = room();
  const { u, alphaU, betaU } = secondRoom(f);
  const said = f.rt.threads.addItem(u.id, {
    kind: 'agent',
    sessionId: alphaU.id,
    personaId: alphaU.personaId,
    handle: 'alpha',
    text: '@beta thanks, that closes it.',
    status: 'done',
  });
  f.rt.threads.patchItem(u.id, said.id, { reactions: [{ emoji: '👍', at: Date.now(), by: betaU.id }] });
  await refusedOnCheck(f);
  assert.ok(f.store.state.sessions[betaU.id].quota, 'beta is out there too');
  assert.equal(linesIn(f, u.id).length, 0, 'no line in the finished conversation');
  assert.equal((f.store.state.inbox[alphaU.id] ?? []).length, 0, 'and nobody woken there');
});

test('#2653 an ask older than six hours isn’t work under way', async () => {
  const f = room();
  const { u, alphaU } = secondRoom(f);
  f.rt.threads.addItem(u.id, {
    kind: 'agent',
    sessionId: alphaU.id,
    personaId: alphaU.personaId,
    handle: 'alpha',
    text: '@beta take part 9',
    status: 'done',
    at: Date.now() - 7 * HOUR,
  });
  await refusedOnCheck(f);
  assert.equal(linesIn(f, u.id).length, 0);
});

test('#2653 a turn the person started, that no agent asked for, posts the line for the person and wakes nobody', async () => {
  const f = room();
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.sendMessage(f.t.id, { text: '@beta check the build' });
  await settle(f.rt);
  const [line] = linesOf(f, 'quota-out');
  assert.ok(line, 'the person reads it here');
  assert.deepEqual(reached(f, line), [], 'no teammate is woken for a turn the person started');
  assert.equal(f.other.calls.length, 0);
});

test('#2653 no line where no teammate can work, as in a room on one quota', async () => {
  const f = room();
  const d = f.rt.createPersona({ handle: 'delta' }); // on beta’s harness, so out with it
  const v = f.rt.createThread({ projectId: 'p1', title: 'V', personaIds: [f.beta.personaId, d.id] });
  const [betaV] = arrange.sessionsIn(f.rt, v.id);
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.delivery.send({ sessionId: betaV.id, threadId: v.id, source: 'mention', text: '@beta go', from: 'delta' });
  await settle(f.rt);
  assert.equal(linesIn(f, v.id).length, 0, 'nobody here could act on it');
});

test('#2653 at the reset, the turn that redoes the cut work reads that its teammates may have taken it, and the room hears it’s back', async () => {
  const f = await outWithPart(Date.now() + HOUR);
  // The reset passes: its wake sends the cut work again (quota-again.mjs), before any turn on the quota has ended well.
  f.rt.sessions.update(f.beta.id, { quota: { ...f.store.state.sessions[f.beta.id].quota, until: Date.now() - 1 } });
  await goAgain(f.rt, f.beta.id);
  await settle(f.rt);
  assert.equal(linesOf(f, 'quota-back').length, 1, 'said at the reset');
  const redo = f.mine.calls.filter((c) => c.handle === 'beta')[1];
  assert.ok(redo, 'the cut work went again');
  assert.match(JSON.stringify(redo.message), /Postbox told your teammates/, 'and its turn read that first');
});

test('#2653 an out agent moved to another harness is said to be back, and its next run-out is said again', async () => {
  const f = await outWithPart(Date.now() + HOUR);
  const persona = f.store.state.personas[f.beta.personaId];
  f.rt.updatePersona(persona.id, { backend: 'other' });
  await settle(f.rt);
  assert.equal(f.store.state.sessions[f.beta.id].quota ?? null, null, 'no longer out');
  assert.equal(linesOf(f, 'quota-back').length, 1);
  assert.equal(f.store.state.sessions[f.beta.id].quotaTold ?? null, null);
});
