// The cap on temporary agents at once (server/child-queue.mjs; designs/architecture/child-sessions.md, “A cap on
// children at once”), on a runtime made of the parts it reads: each computer has its own 4, the first to wait starts
// first, and a child whose task is on its way to its first turn holds a place already.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHILDREN_AT_ONCE, sendTask, startWaiting } from '../server/child-queue.mjs';

/**
 * Children by id: where they run, and how far along they are. @param {Record<string, { host?: string, busy?: boolean,
 * taskWaiting?: boolean, queued?: any, firstTurnDone?: boolean }>} kids
 */
function room(kids) {
  /** @type {any[]} */
  const sent = [];
  const personas = Object.fromEntries(
    Object.entries(kids).map(([id, k]) => [
      `p-${id}`,
      { id: `p-${id}`, remote: k.host ? { hostId: k.host } : null, child: { queued: k.queued ?? null, firstTurnDone: k.firstTurnDone ?? false } },
    ]),
  );
  const sessions = Object.fromEntries(Object.keys(kids).map((id) => [id, { id, personaId: `p-${id}` }]));
  const rt = {
    closing: false,
    store: {
      writable: true,
      pending: {
        sessions: () => sessions,
        session: (/** @type {string} */ id) => sessions[id],
        persona: (/** @type {string} */ id) => personas[id],
        item: () => null,
      },
    },
    running: { busy: (/** @type {string} */ id) => Boolean(kids[id]?.busy) },
    delivery: {
      leaving: new Set(),
      waiting: (/** @type {string} */ id) => (kids[id]?.taskWaiting ? [{ source: 'task' }] : []),
      send: (/** @type {any} */ e) => {
        sent.push(e);
        if (kids[e.sessionId]) kids[e.sessionId].taskWaiting = true; // on its way to its first turn
      },
    },
    personas: { markChild: (/** @type {string} */ id, /** @type {any} */ patch) => Object.assign(personas[id].child, patch) },
    threads: { patchItem: () => {} },
  };
  return { rt, sent, personas, sessions };
}

const atWork = (/** @type {string} */ host = '') =>
  Object.fromEntries(Array.from({ length: CHILDREN_AT_ONCE }, (_, i) => [`${host || 'here'}${i}`, { busy: true, ...(host ? { host } : {}) }]));

test('each computer has its own 4: one on a host starts while 4 are at work here', () => {
  const { rt, sent, personas, sessions } = room({ ...atWork(), onHost: {}, here: {} });
  const task = { threadId: 't', itemId: 'i', from: 'planner' };
  assert.equal(sendTask(rt, sessions.onHost, { ...personas['p-onHost'], remote: { hostId: 'box' } }, task), null, 'the host has room');
  assert.equal(sendTask(rt, sessions.here, personas['p-here'], task), 0, 'this computer has none');
  assert.equal(sent.length, 1);
});

test('the first to wait starts first, whatever order the children are listed in', () => {
  const kids = {
    ...atWork(),
    later: { queued: { threadId: 't', itemId: 'b', from: 'p', at: 2 } },
    first: { queued: { threadId: 't', itemId: 'a', from: 'p', at: 1 } },
  };
  const { rt, sent } = room(kids);
  kids.here0.busy = false; // a place frees
  kids.here0.firstTurnDone = true;
  rt.store.pending.persona('p-here0').child.firstTurnDone = true;
  startWaiting(rt);
  assert.deepEqual(
    sent.map((e) => e.itemId),
    ['a'],
  );
});

test('a child whose task is on its way to its first turn holds a place', () => {
  const kids = { ...atWork(), here3: { taskWaiting: true }, next: {} };
  const { rt, sent, personas, sessions } = room(kids);
  assert.equal(
    sendTask(rt, sessions.next, personas['p-next'], { threadId: 't', itemId: 'i', from: 'p' }),
    0,
    'four hold a place: three at work, one about to be',
  );
  assert.equal(sent.length, 0);
});
