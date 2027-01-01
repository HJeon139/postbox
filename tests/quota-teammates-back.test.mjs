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

test('#2653 a turn the person started, that no agent asked for, still reaches one teammate, as the person may have left', async () => {
  const f = room();
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.sendMessage(f.t.id, { text: '@beta build the importer and ship it' });
  await settle(f.rt);
  const [line] = linesOf(f, 'quota-out');
  assert.ok(line);
  assert.match(line.text, /from the person: "@beta build the importer and ship it"/);
  assert.deepEqual(reached(f, line), ['alpha'], 'with none here having spoken, the first in the room');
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
  const id = f.beta.personaId;
  f.rt.updatePersona(id, { backend: 'other' });
  await settle(f.rt);
  assert.equal(f.store.state.sessions[f.beta.id].quota ?? null, null, 'no longer out');
  assert.equal(linesOf(f, 'quota-back').length, 1);
  assert.match(linesOf(f, 'quota-back')[0].text, /@beta can work again/);
  // Back on its own harness, it runs out again: that’s said again.
  f.rt.updatePersona(id, { backend: 'mock' });
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.delivery.send({ sessionId: f.beta.id, threadId: f.t.id, source: 'mention', text: '@beta take part 4', from: 'alpha' });
  await settle(f.rt);
  assert.equal(linesOf(f, 'quota-out').length, 2);
});

test('#2653 an out agent moved onto a harness that is out too isn’t said to be back', async () => {
  const f = await outWithPart(Date.now() + HOUR);
  f.rt.sessions.update(f.alpha.id, { quota: { until: Date.now() + HOUR, from: 'other' } });
  f.rt.updatePersona(f.beta.personaId, { backend: 'other' });
  await settle(f.rt);
  assert.ok(f.store.state.sessions[f.beta.id].quota, 'still out, on the other harness’s mark');
  assert.equal(linesOf(f, 'quota-back').length, 0);
});

/** alpha asks beta for work in the second conversation, `ago` ms back. @param {any} f @param {any} r @param {number} [ago] */
const asks = (f, r, ago = 0) =>
  f.rt.threads.addItem(r.u.id, {
    kind: 'agent',
    sessionId: r.alphaU.id,
    personaId: r.alphaU.personaId,
    handle: 'alpha',
    text: '@beta take part 9',
    status: 'done',
    at: Date.now() - ago,
  });

test('#2653 what closes an ask is the agent’s own reaction or reply, after it, by time', async () => {
  const cases = [
    {
      want: 1,
      why: 'another agent’s reaction closes nothing',
      set: (/** @type {any} */ f, /** @type {any} */ r) =>
        f.rt.threads.patchItem(r.u.id, asks(f, r).id, { reactions: [{ emoji: '👍', at: Date.now(), by: f.gamma.id }] }),
    },
    { want: 1, why: 'an ask 5 hours old is within 6', set: (/** @type {any} */ f, /** @type {any} */ r) => asks(f, r, 5 * HOUR) },
    {
      want: 0,
      why: 'its reply after the ask closes it',
      set: (/** @type {any} */ f, /** @type {any} */ r) => {
        asks(f, r, 1000);
        f.rt.threads.addItem(r.u.id, { kind: 'agent', sessionId: r.betaU.id, personaId: r.betaU.personaId, handle: 'beta', text: 'Done.', status: 'done' });
      },
    },
    {
      want: 0,
      why: 'its reaction after the ask, to an earlier message, closes it',
      set: (/** @type {any} */ f, /** @type {any} */ r) => {
        const earlier = f.rt.threads.addItem(r.u.id, {
          kind: 'agent',
          sessionId: r.alphaU.id,
          personaId: r.alphaU.personaId,
          handle: 'alpha',
          text: 'Context.',
          status: 'done',
          at: Date.now() - 2000,
        });
        asks(f, r, 1000);
        f.rt.threads.patchItem(r.u.id, earlier.id, { reactions: [{ emoji: '👍', at: Date.now(), by: r.betaU.id }] });
      },
    },
    {
      want: 0,
      why: 'an ask more than 200 items back isn’t read',
      set: (/** @type {any} */ f, /** @type {any} */ r) => {
        asks(f, r, 1000);
        for (let i = 0; i < 201; i++) f.rt.threads.addItem(r.u.id, { kind: 'system', variant: 'note', text: `n${i}` });
      },
    },
  ];
  for (const c of cases) {
    const f = room();
    const r = secondRoom(f);
    c.set(f, r);
    await refusedOnCheck(f);
    assert.equal(linesIn(f, r.u.id).length, c.want, c.why);
  }
});

/** gamma says something here that asks beta for nothing. @param {any} f */
const gammaSpeaks = (f) =>
  f.rt.threads.addItem(f.t.id, {
    kind: 'agent',
    sessionId: f.gamma.id,
    personaId: f.gamma.personaId,
    handle: 'gamma',
    text: 'Tests pass on my side.',
    status: 'done',
  });

test('#2653 the teammate woken can start a turn: a last speaker that failed and waits for the person is passed over', async () => {
  const f = room();
  gammaSpeaks(f);
  f.rt.sessions.update(f.gamma.id, { state: 'failed', needs: { kind: 'failed', itemId: 'it_x', text: 'It failed.' } });
  await refusedOnCheck(f);
  const [line] = linesOf(f, 'quota-out');
  assert.deepEqual(reached(f, line), ['alpha'], 'gamma’s inbox would only hold it');
});

test('#2653 an agent that asked beta for work is woken before the one that spoke last', async () => {
  const f = room();
  f.rt.threads.addItem(f.t.id, {
    kind: 'agent',
    sessionId: f.alpha.id,
    personaId: f.alpha.personaId,
    handle: 'alpha',
    text: '@beta take part 2',
    status: 'done',
    at: Date.now() - 1000,
  });
  gammaSpeaks(f);
  await refusedOnCheck(f);
  assert.deepEqual(reached(f, linesOf(f, 'quota-out')[0]), ['alpha']);
});

test('#2653 who spoke last is read in the last 200 items only', async () => {
  const f = room();
  gammaSpeaks(f);
  for (let i = 0; i < 201; i++) f.rt.threads.addItem(f.t.id, { kind: 'system', variant: 'note', text: `n${i}` });
  await refusedOnCheck(f);
  assert.deepEqual(reached(f, linesOf(f, 'quota-out')[0]), ['alpha'], 'past the bound, the first in the room');
});
