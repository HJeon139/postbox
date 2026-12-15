// #2230 with #2064: the pass that deletes a deleted conversation’s files (server/file-orphans.mjs), and messages sent
// while their files upload (server/arriving-uploads.mjs). A file that lands late, or again, is never taken with it.

import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { ArrivingUploads } from '../server/arriving-uploads.mjs';
import { upload } from '../server/upload.mjs';
import { room } from './file-orphans-fixture.mjs';

const UP = 'up_aaaaaaaaaaaa_aaaaaaaaaaaaaaaa';

/** A room with uploads as the server has them, sent by `send`, and named on their way by messages in `threads`. */
async function arriving(t, ...threads) {
  const r = await room(t);
  const { store, blobs } = r;
  const patchItem = (threadId, id, patch) => store.emit('item.patch', { threadId, id, patch });
  const uploads = new ArrivingUploads({ store, threads: { patchItem }, delivery: /** @type {any} */ ({ wake() {} }), gated: (fn) => fn() });
  for (const threadId of threads) {
    const attachments = uploads.attached([{ kind: 'file', uploadId: UP, name: 'a.png', upload: 'arriving' }]);
    const item = { id: `it_up_${threadId}`, kind: 'user', attachments };
    store.emit('item.add', { threadId, item });
    uploads.posted(threadId, item, []);
  }
  const send = async (bytes, id = '') => {
    const req = Object.assign(Readable.from([Buffer.from(bytes)]), { headers: { 'x-upload-id': id, 'x-filename': 'a.png', 'content-type': 'image/png' } });
    return upload(/** @type {any} */ (req), { blobs, store, uploads });
  };
  return Object.assign(r, { send });
}

/** Restarts as if the days an upload waits for a draft had passed. */
const later = async (t, r) => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 30 * 24 * 3600 * 1000);
  await r.restart();
};

test('#2230 a file that lands after its conversation was deleted stays, and stops nothing', async (t) => {
  const r = await arriving(t, 'c1');
  const other = await r.upload('attached');
  r.attach('c1', other.id);
  r.erase('c1');
  const late = await r.send('late', UP);
  await later(t, r);
  assert.ok(r.there(late.sha256), 'nothing released it');
  assert.ok(!r.there(other.sha), r.warnings.join('\n'));
});

test('#2230 a file that landed in a message of each conversation stays for the one that’s here', async (t) => {
  const r = await arriving(t, 'c1', 'c2');
  const file = await r.send('both', UP);
  assert.equal(r.store.state.items.c2[0].attachments[0].fileId, file.id);
  r.erase('c1');
  await later(t, r);
  assert.ok(r.there(file.sha256));
});

test('#2230 a file that landed in a message goes once its conversation is deleted, as any attachment does', async (t) => {
  const r = await arriving(t, 'c1');
  const file = await r.send('only here', UP);
  r.erase('c1');
  await later(t, r);
  assert.ok(!r.there(file.sha256), r.warnings.join('\n'));
});

test('#2230 the same bytes uploaded again after the delete stay for the upload that isn’t sent yet', async (t) => {
  const r = await arriving(t);
  const first = await r.upload('twice');
  r.attach('c1', first.id);
  r.erase('c1');
  const again = await r.send('twice');
  assert.equal(again.sha256, first.sha);
  await later(t, r);
  assert.ok(r.there(first.sha));
});
