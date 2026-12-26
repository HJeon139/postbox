// The cap on temporary agents at once (server/child-queue.mjs; designs/architecture/child-sessions.md, “A cap on
// children at once”), on a runtime made of the parts it reads: each computer has its own cap, 4 unless it sets one
// (#2576), the first to wait starts first, and a child whose task is on its way to its first turn holds a place already.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atOnceOn, listenCapRaised, sendTask, startWaiting } from '../server/child-queue.mjs';
import { saveSettings } from '../server/settings-route.mjs';
import { checkHostSettings, HELPERS_AT_ONCE } from '../shared/remote-settings.mjs';
import { heldStore, until } from './stop-reply-fixture.mjs';

/**
 * Children by id: where they run, and how far along they are. @param {Record<string, { host?: string, busy?: boolean,
 * taskWaiting?: boolean, queued?: any, firstTurnDone?: boolean }>} kids
 * @param {any} [s]  the settings each computer has: this one’s, and its hosts’
 */
function room(kids, s = { settings: {}, hosts: {} }) {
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
    s,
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
    listeners: /** @type {((ev: any) => void)[]} */ ([]),
  };
  Object.assign(rt.store, { subscribe: (/** @type {(ev: any) => void} */ f) => rt.listeners.push(f) });
  return { rt, sent, personas, sessions };
}

const atWork = (/** @type {string} */ host = '', n = HELPERS_AT_ONCE) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`${host || 'here'}${i}`, { busy: true, ...(host ? { host } : {}) }]));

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

const task = { threadId: 't', itemId: 'i', from: 'planner' };

test('a computer with no setting keeps 4, as before the setting', () => {
  const { rt } = room({});
  assert.equal(HELPERS_AT_ONCE, 4);
  assert.equal(atOnceOn(rt, ''), 4);
  assert.equal(atOnceOn(rt, 'box'), 4, 'a host saved before the setting');
});

test('this computer’s setting raises its cap, and a host’s own stays', () => {
  const kids = { ...atWork('', 5), ...atWork('box'), here: {}, onHost: { host: 'box' } };
  const { rt, sent, personas, sessions } = room(kids, { settings: { helpersAtOnce: 6 }, hosts: { box: { settings: {} } } });
  assert.equal(sendTask(rt, sessions.here, personas['p-here'], task), null, 'the sixth starts here');
  assert.equal(sendTask(rt, sessions.onHost, personas['p-onHost'], task), 0, 'the host keeps 4');
  assert.equal(sent.length, 1);
});

test('a host’s setting is its own: 2 there, while this computer keeps 4', () => {
  const kids = { ...atWork('box', 2), onHost: { host: 'box' }, here: {} };
  const { rt, sent, personas, sessions } = room(kids, { settings: {}, hosts: { box: { settings: { helpersAtOnce: 2 } } } });
  assert.equal(sendTask(rt, sessions.onHost, personas['p-onHost'], task), 0, 'the third waits on the host');
  assert.equal(sendTask(rt, sessions.here, personas['p-here'], task), null, 'this computer has room');
  assert.equal(sent.length, 1);
});

test('a lowered cap starts no one until enough have finished, and stops none at work', () => {
  const kids = { ...atWork(), later: { queued: { threadId: 't', itemId: 'b', from: 'p', at: 1 } } };
  const { rt, sent } = room(kids, { settings: { helpersAtOnce: 2 }, hosts: {} });
  for (const id of ['here0', 'here1']) {
    kids[id].busy = false;
    rt.store.pending.persona(`p-${id}`).child.firstTurnDone = true;
  }
  startWaiting(rt);
  assert.equal(sent.length, 0, 'two still hold a place, the most now');
  assert.ok(kids.here2.busy && kids.here3.busy, 'none at work is stopped');
  kids.here2.busy = false;
  rt.store.pending.persona('p-here2').child.firstTurnDone = true;
  startWaiting(rt);
  assert.deepEqual(
    sent.map((e) => e.itemId),
    ['b'],
  );
});

test('the setting takes 1 to 64, here and on a host, and refuses the rest with the range', () => {
  /** @type {any[]} */
  const emitted = [];
  const store = { state: { settings: { theme: 'system' } }, emit: (/** @type {string} */ _k, /** @type {any} */ p) => emitted.push(p) };
  saveSettings(store, { helpersAtOnce: 8 });
  assert.deepEqual(emitted, [{ helpersAtOnce: 8 }]);
  for (const bad of [0, 65, 2.5, '8', null]) {
    assert.throws(
      () => saveSettings(store, { helpersAtOnce: bad }),
      (/** @type {any} */ e) => e.status === 422 && /1 to 64/.test(e.message),
    );
    const r = checkHostSettings({ helpersAtOnce: bad });
    assert.ok(!r.ok && /1 to 64/.test(r.error), `a host refuses ${bad}`);
  }
  assert.equal(emitted.length, 1, 'a refused value saves nothing');
  const host = checkHostSettings({ helpersAtOnce: 12 });
  assert.ok(host.ok && host.value.helpersAtOnce === 12);
});

test('#2725 saveSettings answers with the saved value and no seq while a commit is waiting', async () => {
  const h = await heldStore();
  const { store } = h;
  const first = saveSettings(store, { helpersAtOnce: 4 });
  assert.equal(first.helpersAtOnce, 4);
  assert.equal(typeof first.seq, 'number');
  await store.flush();

  h.hold();
  const pending = store.commit([{ type: 'project', data: { id: 'pr_hold', name: 'Hold', folder: '/tmp' } }]);
  await h.atSync;
  await until(() => store.waitingCommits === 1, 'commit waiting in fsync');

  const during = saveSettings(store, { helpersAtOnce: 8 });
  assert.equal(during.helpersAtOnce, 8, 'answer carries the new value even while held behind a commit');
  assert.equal(Object.hasOwn(during, 'seq'), false, 'held answer carries no seq');

  h.release();
  await pending;
  await store.flush();
  assert.equal(store.state.settings.helpersAtOnce, 8);
  const after = saveSettings(store, { helpersAtOnce: 12 });
  assert.equal(after.helpersAtOnce, 12);
  assert.equal(typeof after.seq, 'number');
  assert.ok(after.seq > first.seq);
  await store.close();
});

test('raising the number starts those waiting at once, with no turn ending anywhere', async () => {
  const kids = { ...atWork(), next: { queued: { threadId: 't', itemId: 'b', from: 'p', at: 1 } } };
  const s = { settings: {}, hosts: {} };
  const { rt, sent } = room(kids, s);
  listenCapRaised(rt);
  s.settings = { helpersAtOnce: 5 };
  for (const f of rt.listeners) f({ type: 'settings', data: { helpersAtOnce: 5 } });
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(
    sent.map((e) => e.itemId),
    ['b'],
  );
});

test('raising a host’s number starts those waiting on it', async () => {
  const kids = { ...atWork('box'), next: { host: 'box', queued: { threadId: 't', itemId: 'c', from: 'p', at: 1 } } };
  const s = { settings: {}, hosts: { box: { settings: {} } } };
  const { rt, sent } = room(kids, s);
  listenCapRaised(rt);
  s.hosts.box.settings = { helpersAtOnce: 5 };
  for (const f of rt.listeners) f({ type: 'host', data: { id: 'box' } });
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(
    sent.map((e) => e.itemId),
    ['c'],
  );
});
