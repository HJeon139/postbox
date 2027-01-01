// Which of a task’s paths git ignores, asked of the computer its child’s copy is on (#2594, server/child-places.mjs;
// designs/architecture/child-sessions.md, “An ignored input”): a host’s daemon answers for a copy there, and nothing
// it names beyond what it was asked keeps a path its starter’s.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { ignoredAt } from '../server/child-places.mjs';
import { message } from '../shared/remote-protocol.mjs';

const dir = '/home/user/postbox-work/children/th_1-brisk-otter';
const place = { folder: dir, dir, repo: '/srv/app', branch: 'postbox/brisk-otter', base: 'a'.repeat(40), repos: ['/srv/app'] };
const parent = { remote: { hostId: 'h1' } };
const paths = ['/srv/app/scratch/draft.md', '/srv/app/a.txt'];

/** A host whose daemon answers each `place` with `answer(msg)`; `sent` holds what Postbox sent it. @param {(msg: any) => any} answer */
function hostAnswering(answer) {
  /** @type {any[]} */
  const sent = [];
  const link = Object.assign(new EventEmitter(), {
    connected: true,
    send: (/** @type {any} */ m) => {
      const msg = typeof m === 'string' ? JSON.parse(m) : m;
      sent.push(msg);
      if (msg.type === 'place') queueMicrotask(() => link.emit('message', answer(msg)));
      return true;
    },
  });
  return { sent, remote: { hosts: { need() {}, release() {}, ensureWelcome: async () => ({}), link: () => link } } };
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
