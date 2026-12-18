// #2064: the person sends while files upload (server/arriving-uploads.mjs). Send was refused until every upload ended,
// so a large file kept the person at the composer and the agents from their turn. The message now posts at once with
// each file still on its way marked arriving, its agents’ entries wait for the upload’s end, and that end, landed or
// not, settles the file in the message and wakes them. One that never begins, or that a restart cut off, fails.

import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { Blobs } from '../server/blobs.mjs';
import { upload } from '../server/upload.mjs';
import * as arrange from './arrange.mjs';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';
import { UNTIL_MS } from './until-turns.mjs';

const UP = 'up_aaaaaaaaaaaa_aaaaaaaaaaaaaaaa';
const SHA = 'cd'.repeat(32);
const ARRIVING = { kind: 'file', uploadId: UP, name: 'big.mov', type: 'video/quicktime', size: 900 };
const FILE = { id: 'fi_big', name: 'big.mov', type: 'video/quicktime', size: 900, sha256: SHA, at: 1 };
const STORED = { kind: 'file', fileId: 'fi_big', name: 'big.mov', type: 'video/quicktime', size: 900 };

/** Waits until `ok` holds, a few ms at a time, as the fixture’s settle does. @param {() => boolean} ok */
async function waitFor(ok) {
  const end = performance.now() + UNTIL_MS; // real time, not a count of polls a loaded runner outlasts
  while (!ok() && performance.now() < end) await sleep(5);
  assert.ok(ok(), 'it never held');
}
const itemOf = (store, t, id) => store.state.items[t.id].find((i) => i.id === id);
const callsFor = (adapter, se) => adapter.calls.filter((c) => c.sessionId === se.id);

/** The file’s upload lands: stored, as POST /api/files stores it, and settled in the messages that name it. */
function land(rt, store) {
  store.emit('file', FILE);
  rt.uploads.landed(UP, FILE);
}

test('#2064 a message sent while its file uploads posts at once, and its agent isn’t woken until the file lands', async () => {
  const { rt, store, adapter, t, beta } = setup();
  rt.uploads.begin(UP);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  assert.deepEqual(itemOf(store, t, item.id).attachments, [{ ...ARRIVING, upload: 'arriving' }]);
  await settle(rt);
  assert.equal(callsFor(adapter, beta).length, 0, 'no turn for a file that isn’t there');
  assert.equal(rt.delivery.waiting(beta.id).length, 1, 'its entry waits');
  land(rt, store);
  assert.deepEqual(itemOf(store, t, item.id).attachments, [STORED]);
  await settle(rt);
  const [call] = callsFor(adapter, beta);
  assert.ok(call, 'woken once the file landed');
  // The stored file, as any attachment: this runtime has no blob store, so no path is printed beside it.
  assert.deepEqual(call.message.attachments, [STORED]);
  assert.match(formatMessage(call.message), /^- big\.mov \(video\/quicktime\)$/m);
});

test('#2064 an upload that fails is said on its attachment, and the agent is told the file didn’t arrive', async () => {
  const { rt, store, adapter, t, beta } = setup();
  rt.uploads.begin(UP);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  rt.uploads.failed(UP, 'The upload stopped before the whole file arrived. Attach it again.');
  const [a] = itemOf(store, t, item.id).attachments;
  assert.equal(a.upload, 'failed');
  assert.equal(a.error, 'The upload stopped before the whole file arrived. Attach it again.');
  await settle(rt);
  const [call] = callsFor(adapter, beta);
  assert.ok(call, 'woken: it never waits on an upload that ended');
  assert.match(
    formatMessage(call.message),
    /^- big\.mov \(video\/quicktime\) \(didn’t arrive: The upload stopped before the whole file arrived\. Attach it again\.\)$/m,
  );
});

test('#2064 a file whose upload landed before the message arrived is attached as stored, and its agent woken at once', async () => {
  const { rt, store, adapter, t, beta } = setup();
  rt.uploads.begin(UP);
  land(rt, store);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  assert.deepEqual(itemOf(store, t, item.id).attachments, [STORED]);
  await settle(rt);
  assert.equal(callsFor(adapter, beta).length, 1);
});

test('#2064 an upload Postbox never sees begin fails after its wait, and the agent is woken', async (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, store, adapter, t, beta } = setup();
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  tt.mock.timers.tick(rt.uploads.unseenMs - 1);
  assert.equal(itemOf(store, t, item.id).attachments[0].upload, 'arriving');
  tt.mock.timers.tick(1);
  const [a] = itemOf(store, t, item.id).attachments;
  assert.equal(a.upload, 'failed');
  assert.match(a.error, /never reached Postbox/);
  tt.mock.timers.reset();
  await settle(rt);
  assert.equal(callsFor(adapter, beta).length, 1);
});

test('#2064 an upload that begins after the message named it isn’t failed by the wait for it', async (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, store, t } = setup();
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  rt.uploads.begin(UP);
  tt.mock.timers.tick(rt.uploads.unseenMs * 2);
  assert.equal(itemOf(store, t, item.id).attachments[0].upload, 'arriving');
  land(rt, store);
  assert.deepEqual(itemOf(store, t, item.id).attachments, [STORED]);
  tt.mock.timers.reset();
  await settle(rt);
});

test('#2064 a message’s second file is waited for from when its first ends, since the page sends them one after another', async (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, store, t } = setup();
  const SECOND = { ...ARRIVING, uploadId: 'up_aaaaaaaaaaaa_bbbbbbbbbbbbbbbb', name: 'second.mov' };
  rt.uploads.begin(UP);
  const { item } = rt.sendMessage(t.id, { text: '@beta read these', attachments: [ARRIVING, SECOND] });
  // The first file takes longer than the wait: the second can’t begin until it ends.
  tt.mock.timers.tick(rt.uploads.unseenMs * 3);
  assert.equal(itemOf(store, t, item.id).attachments[1].upload, 'arriving', 'not failed while the first still uploads');
  land(rt, store);
  tt.mock.timers.tick(rt.uploads.unseenMs - 1);
  assert.equal(itemOf(store, t, item.id).attachments[1].upload, 'arriving', 'waited for afresh once the first ended');
  tt.mock.timers.tick(1);
  assert.match(itemOf(store, t, item.id).attachments[1].error, /never reached Postbox/, 'one that then never begins still fails');
  tt.mock.timers.reset();
  await settle(rt);
});

test('#2064 a restart fails the files a waiting message still waited for, so its agent isn’t held', async () => {
  const { rt, store, t, beta } = setup();
  rt.uploads.begin(UP);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  rt.uploads.restarted();
  const [a] = itemOf(store, t, item.id).attachments;
  assert.equal(a.upload, 'failed');
  assert.match(a.error, /Postbox restarted/);
  assert.equal(rt.delivery.ready(beta.id), true, 'free to start once the inboxes are woken');
  await settle(rt);
});

test('#2064 Send now with a file still uploading doesn’t stop the agent’s turn, and the message goes once the file lands', async () => {
  const { rt, store, adapter, t, beta } = setup();
  const busy = held();
  adapter.next.push(busy.step);
  rt.sendMessage(t.id, { text: '@beta start' });
  await waitFor(() => rt.turns.has(beta.id));
  rt.uploads.begin(UP);
  rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING], sendNow: true });
  assert.ok(rt.turns.has(beta.id) && !rt.exiting.has(beta.id), 'the running turn isn’t stopped');
  busy.release();
  await settle(rt);
  assert.ok(!callsFor(adapter, beta).some((c) => formatMessage(c.message).includes('read this')), 'not given before its file');
  land(rt, store);
  await settle(rt);
  assert.ok(
    callsFor(adapter, beta).some((c) => formatMessage(c.message).includes('read this')),
    'given once its file landed',
  );
});

test('#2064 Send now from the queue on a message whose file is still uploading is refused, and stops nothing', async () => {
  const { rt, adapter, t, beta } = setup();
  const busy = held();
  adapter.next.push(busy.step);
  rt.sendMessage(t.id, { text: '@beta start' });
  await waitFor(() => rt.turns.has(beta.id));
  rt.uploads.begin(UP);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  const entry = rt.delivery.waiting(beta.id).find((e) => e.itemId === item.id);
  assert.throws(
    () => rt.sendQueuedNow(t.id, entry.id),
    (e) => e.status === 409 && /still uploading/.test(e.message),
  );
  assert.ok(rt.turns.has(beta.id) && !rt.exiting.has(beta.id), 'the running turn isn’t stopped');
  assert.equal(rt.delivery.inbox(beta.id).find((e) => e.id === entry.id).state, 'waiting', 'the entry still waits');
  rt.uploads.failed(UP, 'gone');
  busy.release();
  await settle(rt);
});

test('#2064 another message to the agent goes on while one waits for its file, and the waiting one isn’t taken with it', async () => {
  const { rt, store, adapter, t, beta } = setup();
  rt.uploads.begin(UP);
  rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  rt.sendMessage(t.id, { text: '@beta and meanwhile this' });
  await settle(rt);
  const first = callsFor(adapter, beta);
  assert.equal(first.length, 1);
  assert.ok(!formatMessage(first[0].message).includes('read this'), 'the message whose file is on its way waits');
  land(rt, store);
  await settle(rt);
  assert.match(formatMessage(callsFor(adapter, beta)[1].message), /read this/);
});

test('#2064 an attachment still uploading with an id that isn’t an upload’s is refused with a 422, and nothing is posted', () => {
  const { rt, store, t } = setup();
  for (const uploadId of ['fi_1', 'up_short', 7, `up_${'a'.repeat(20)}/../x`])
    assert.throws(
      () => rt.sendMessage(t.id, { text: '@beta read this', attachments: [{ ...ARRIVING, uploadId }] }),
      (e) => e.status === 422 && /id of its upload/.test(e.message),
      String(uploadId),
    );
  assert.deepEqual(store.state.items[t.id] ?? [], [], 'nothing posted');
});

test('#2064 the other agents reading the room see the file is still uploading', async () => {
  const { rt, t } = setup();
  rt.uploads.begin(UP);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  assert.match(arrange.describeItem(rt, item), /\[attached: big\.mov \(still uploading\)\]/);
  rt.uploads.failed(UP, 'gone');
  await settle(rt);
});

/** The upload route’s request: a body of `size` bytes, named by the page’s upload id. */
const request = (body, uploadId = UP) =>
  Object.assign(Readable.from(body), { headers: { 'x-filename': 'big.mov', 'content-type': 'video/quicktime', 'x-upload-id': uploadId } });
const roomy = async () => ({ bsize: 4096, bavail: 1e9 });

test('#2064 the upload route settles the message that named its upload id when the file lands', async () => {
  const { rt, store, t } = setup();
  const blobs = new Blobs(tempDir('pb-pending-upload-'));
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  const r = await upload(/** @type {any} */ (request([Buffer.alloc(900, 1)])), { blobs, store, statfs: roomy, uploads: rt.uploads });
  const [a] = itemOf(store, t, item.id).attachments;
  assert.deepEqual(a, { kind: 'file', fileId: r.id, name: 'big.mov', type: 'video/quicktime', size: 900 });
  await settle(rt);
});

test('#2064 the upload route fails the message’s file when its body stops before the end', async () => {
  const { rt, store, t } = setup();
  const blobs = new Blobs(tempDir('pb-pending-cut-'));
  async function* cut() {
    yield Buffer.alloc(100, 1);
    throw Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
  }
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  const r = await upload(/** @type {any} */ (request(cut())), { blobs, store, statfs: roomy, uploads: rt.uploads }).catch((e) => e);
  assert.equal(r.status, 400);
  const [a] = itemOf(store, t, item.id).attachments;
  assert.equal(a.upload, 'failed');
  assert.match(a.error, /stopped before the whole file arrived/);
  await settle(rt);
});
