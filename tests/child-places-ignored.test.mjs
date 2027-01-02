// Which of a task’s paths git ignores, asked of the computer its child’s copy is on (#2594, server/child-places.mjs;
// designs/architecture/child-sessions.md, “An ignored input”): a host’s daemon answers for a copy there, and nothing
// it names beyond what it was asked keeps a path its starter’s.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { ignoredAt } from '../server/child-places.mjs';
import { askPlace } from '../server/remote/hosts-places.mjs';
import { message } from '../shared/remote-protocol.mjs';

const dir = '/home/user/postbox-work/children/th_1-brisk-otter';
const place = { folder: dir, dir, repo: '/srv/app', branch: 'postbox/brisk-otter', base: 'a'.repeat(40), repos: ['/srv/app'] };
const parent = { remote: { hostId: 'h1' } };
const paths = ['/srv/app/scratch/draft.md', '/srv/app/a.txt'];

/**
 * A host whose daemon answers each `place` with `answer(msg)`, or not yet when that’s null; `sent` holds what Postbox sent
 * it, and `link` can answer later. @param {(msg: any) => any} answer
 */
function hostAnswering(answer) {
  /** @type {any[]} */
  const sent = [];
  const link = Object.assign(new EventEmitter(), {
    connected: true,
    send: (/** @type {any} */ m) => {
      const msg = typeof m === 'string' ? JSON.parse(m) : m;
      sent.push(msg);
      const said = msg.type === 'place' ? answer(msg) : null;
      if (said) queueMicrotask(() => link.emit('message', said));
      return true;
    },
  });
  return { sent, link, remote: { hosts: { need() {}, release() {}, ensureWelcome: async () => ({}), link: () => link } } };
}

test('a child’s copy on a host is asked of that host’s daemon, which names the paths git ignores there', async () => {
  const rt = hostAnswering((msg) => ({ type: 'placed', id: msg.id, ignored: [paths[0]] }));
  assert.deepEqual(await ignoredAt(rt, parent, place, paths), [paths[0]]);
  assert.deepEqual(
    rt.sent.map(({ do: what, place: p, paths: asked }) => ({ what, p, asked })),
    [{ what: 'ignored', p: place, asked: paths }],
  );
  assert.doesNotThrow(() => message('postbox-to-daemon', 'place', { id: 'p1', do: 'ignored', place, paths }));
  assert.doesNotThrow(() => message('daemon-to-postbox', 'placed', { id: 'p1', ignored: [paths[0]] }));
});

test('a path the host names that it wasn’t asked about keeps nothing its starter’s', async () => {
  const rt = hostAnswering((msg) => ({ type: 'placed', id: msg.id, ignored: ['/home/user/.ssh/id_ed25519', paths[1]] }));
  assert.deepEqual(await ignoredAt(rt, parent, place, paths), [paths[1]]);
});

test('a task that names no path in the folder asks nothing', async () => {
  const rt = hostAnswering(() => assert.fail('asked'));
  assert.deepEqual(await ignoredAt(rt, parent, place, []), []);
  assert.deepEqual(rt.sent, []);
});

test('a daemon from before the ask, or one that can’t say, keeps no path its starter’s, and the child still starts', async () => {
  const older = { type: 'error', code: 'bad-message', message: 'place.do must be one of open, close, drop; got “ignored”.' };
  const cantSay = (/** @type {any} */ msg) => ({ type: 'placed', id: msg.id, why: 'git gave no reason' });
  for (const answer of [() => older, cantSay]) assert.deepEqual(await ignoredAt(hostAnswering(answer), parent, place, paths), []);
});

test('an older daemon’s refusal of the ask is that ask’s alone: another child’s close waiting on the link still gets its answer', async () => {
  // As a daemon from before the ask words it: shared/remote-protocol-place.mjs’s check on main before #2594.
  const older = {
    type: 'error',
    code: 'bad-message',
    message: 'place.do must be one of open, close, drop, forget, forget-kept, snapshot, bundle, take, have, arrive, taken; got “ignored”.',
  };
  const rt = hostAnswering((msg) => (msg.do === 'ignored' ? older : null));
  const closing = askPlace(rt.remote.hosts, 'h1', { do: 'close', place, message: 'What @brisk-otter left' }).then(
    (answer) => answer,
    (e) => e,
  );
  assert.deepEqual(await ignoredAt(rt, parent, place, paths), [], 'the lookup falls back: every path is rewritten');
  const close = rt.sent.find((m) => m.do === 'close');
  const left = { branch: null, files: [], more: 0 };
  rt.link.emit('message', { type: 'placed', id: close.id, left });
  const closed = await closing;
  assert.ok(!(closed instanceof Error), `the close failed: ${closed?.message}`);
  assert.deepEqual(closed.left, left);
});

test('a child on another computer than its starter asks its starter’s host nothing, and every path becomes its copy’s', async () => {
  const rt = hostAnswering((msg) => ({ type: 'placed', id: msg.id, ignored: [paths[0]] }));
  const back = { hostId: 'h1', repo: '/srv/app', name: 'th_1-brisk-otter', base: 'a'.repeat(40) };
  assert.deepEqual(await ignoredAt(rt, parent, place, paths, back), []);
  assert.deepEqual(rt.sent, [], 'its starter’s host was asked');
});

test('a host that never answers holds the start 5 seconds at most, then no path is kept its starter’s', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const rt = hostAnswering(() => null);
  /** @type {any} */
  let got = 'waiting';
  const asking = ignoredAt(rt, parent, place, paths).then((ignored) => {
    got = ignored;
  });
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  await settle();
  assert.equal(rt.sent.length, 1, 'the host was asked');
  t.mock.timers.tick(4_999);
  await settle();
  assert.equal(got, 'waiting', 'it gave up before 5 seconds');
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(got, [], 'it still waited after 5 seconds');
  await asking;
});
