// What a host answers of a temporary agent’s kept files (#2594, server/child-places.mjs): only the folder beside that
// child’s own worktree there is named to its parent.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import { closeKeeping } from '../server/child-kept.mjs';
import { closeAt } from '../server/child-places.mjs';
import { keptText } from '../server/child-work-text.mjs';
import { tempDir } from './temp-dirs.mjs';

const dir = '/home/user/postbox-work/children/th_1-brisk-otter';
const place = { folder: dir, dir, repo: '/srv/app', branch: 'postbox/brisk-otter', base: 'a'.repeat(40), repos: ['/srv/app'] };

/**
 * A host whose daemon answers a close with `left`, and `more` beside it, or with `error` in place of an answer; `sent`
 * holds what Postbox sent it. @param {any} left @param {any} [error] @param {any} [more]
 */
function hostAnswering(left, error, more = {}) {
  /** @type {any[]} */
  const sent = [];
  const link = Object.assign(new EventEmitter(), {
    connected: true,
    send: (/** @type {any} */ m) => {
      const msg = typeof m === 'string' ? JSON.parse(m) : m;
      sent.push(msg);
      if (msg.type === 'place') queueMicrotask(() => link.emit('message', error ?? { type: 'placed', id: msg.id, left, ...more }));
      return true;
    },
  });
  return { sent, remote: { hosts: { need() {}, release() {}, ensureWelcome: async () => ({}), link: () => link } } };
}

test('a host that names another kept folder than the one beside the child’s worktree there is refused', async () => {
  const persona = { remote: { hostId: 'h1' }, child: { place } };
  const ours = { branch: null, files: [], more: 0, kept: { dir: '/home/user/postbox-work/children/kept/th_1-brisk-otter', files: ['a.txt'], more: 0 } };
  assert.deepEqual(await closeAt(hostAnswering(ours), persona, 'x'), ours);
  const other = { ...ours, kept: { ...ours.kept, dir: '/home/user/.ssh' } };
  const left = await closeAt(hostAnswering(other), persona, 'x');
  assert.match(left.why ?? '', /another kept folder than its own/);
  assert.equal(left.kept, undefined, 'nothing names that folder to its parent');
});

test('a host’s close is noted on its conversation before it’s asked, so a close that fails still leaves it for the delete', async () => {
  /** @type {any} */
  let record = {};
  const rt = {
    remote: {
      hosts: { need() {}, release() {}, ensureWelcome: async () => Promise.reject(Object.assign(new Error('the host is gone'), { code: 'no-host' })) },
    },
    threads: { conversationToWrite: () => 'th_1', patch: (/** @type {string} */ _id, /** @type {any} */ fn) => (record = { ...record, ...fn(record) }) },
  };
  const left = await closeKeeping(rt, { threadId: 'th_1' }, { remote: { hostId: 'h1' }, child: { place } }, 'x');
  assert.match(left.why ?? '', /the host is gone/);
  assert.deepEqual(record.keptOn, ['h1']);
});

test('a daemon from before forget-kept, which refuses its `do` as a bad place, is read at once as an older Postbox there', async () => {
  const persona = { remote: { hostId: 'h1' }, child: { place } };
  const older = { type: 'error', code: 'bad-message', message: 'place.do must be one of open, close, drop; got “close”.' };
  const left = await closeAt(hostAnswering(null, older), persona, 'x');
  assert.match(left.why ?? '', /Postbox there is an older version/, 'not ten minutes of waiting for an answer that won’t come');
});

test('a host a child moved to that names another kept folder than the one beside its worktree there is refused', async () => {
  const back = { hostId: null, repo: '/srv/app', name: 'th_1-brisk-otter', base: 'a'.repeat(40) };
  const persona = { remote: { hostId: 'h2' }, child: { place, back } };
  const other = { branch: null, files: [], more: 0, kept: { dir: '/home/user/.ssh', files: ['a.txt'], more: 0 } };
  const rt = { ...hostAnswering(other), config: { workRoot: join(tempDir('pb-kept-moved-'), 'workspaces') } };
  const left = await closeAt(rt, persona, 'x');
  assert.match(left.why ?? '', /another kept folder than its own/);
  assert.equal(left.kept, undefined, 'nothing names that folder to its parent');
});

test('a child that moved to a host is noted on its conversation under that host, which holds its kept files', async () => {
  /** @type {any} */
  let record = {};
  const rt = {
    ...hostAnswering({ branch: null, files: [], more: 0 }),
    config: { workRoot: join(tempDir('pb-kept-moved-'), 'workspaces') },
    threads: { conversationToWrite: () => 'th_1', patch: (/** @type {string} */ _id, /** @type {any} */ fn) => (record = { ...record, ...fn(record) }) },
  };
  const back = { hostId: 'h1', repo: '/srv/app', name: 'th_1-brisk-otter', base: 'a'.repeat(40) };
  await closeKeeping(rt, { threadId: 'th_1' }, { remote: { hostId: 'h2' }, child: { place, back } }, 'x').catch(() => {});
  assert.deepEqual(record.keptOn, ['h2'], 'the host it worked on, not its parent’s');
});

test('its parent is told the kept folder is on the computer it worked on, for one that moved', () => {
  const kept = { dir: '/home/user/postbox-work/children/kept/th_1-brisk-otter', files: ['out/'], more: 0 };
  assert.match(
    keptText(kept, { hostId: 'h1' }),
    /kept them in \/home\/user\/postbox-work\/children\/kept\/th_1-brisk-otter, on the computer it worked on: out\//,
  );
  assert.doesNotMatch(keptText(kept), /computer it worked on/);
});

test('a host a child moved to that answers with another branch, or no answer of what it left, is refused, and its bundle ended', async () => {
  const back = { hostId: null, repo: '/srv/app', name: 'th_1-brisk-otter', base: 'a'.repeat(40) };
  const persona = { remote: { hostId: 'h2' }, child: { place, back } };
  const workRoot = join(tempDir('pb-kept-moved-'), 'workspaces');
  const bundle = { transfer: '0b1c2d3e-4f50-4617-8899-aabbccddeeff', size: 3, sha256: 'a'.repeat(64) };
  const other = { ...hostAnswering({ branch: 'main', files: ['a.txt'], more: 0 }, undefined, { bundle }), config: { workRoot } };
  assert.match((await closeAt(other, persona, 'x')).why ?? '', /another branch than its own/);
  assert.ok(
    other.sent.some((m) => m.type === 'file-end' && m.transfer === bundle.transfer),
    'the bundle it sent is ended, not left open',
  );
  const none = { ...hostAnswering(undefined), config: { workRoot } };
  assert.match((await closeAt(none, persona, 'x')).why ?? '', /another branch than its own/, 'an answer with nothing left in it');
});
