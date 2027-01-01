// Where a review picture attached to a turn’s message is read (#2581, server/message-attachments.mjs, attachmentPath):
// its typed copy in its review’s own folder, built from the review and the hash of one of its files, never the path
// the attachment carries.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { room } from './review-pictures-room.mjs';

test('a review picture’s path is its typed copy in its review’s folder, and one the review doesn’t show has none', async () => {
  const f = await room();
  const [p] = f.asked().message.pictures.given;
  const pathOf = (/** @type {any} */ a) => f.rt.assets.attachmentPath(f.t.id, a);
  assert.equal(pathOf(p), p.path, 'the copy the turn carried');
  assert.equal(pathOf({ ...p, path: '/etc/passwd' }), p.path, 'whatever path the attachment carries');
  assert.equal(pathOf({ kind: 'review-picture', path: '/etc/passwd' }), null, 'one that names no review');
  assert.equal(pathOf({ ...p, sha256: 'f'.repeat(64) }), null, 'a hash none of the review’s files has');
  assert.equal(pathOf({ ...p, itemId: 'it_missing' }), null, 'a review that isn’t there');
});
