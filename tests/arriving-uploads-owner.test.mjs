// #2064: whose an upload is, and that its end is never lost (server/arriving-uploads.mjs). What a message’s files do in
// the ordinary case is tests/arriving-uploads.test.mjs.

import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { Blobs } from '../server/blobs.mjs';
import { upload } from '../server/upload.mjs';
import { eio } from './outage-log.mjs';
import { settle, setup } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const UP = 'up_aaaaaaaaaaaaaaaaaaaa';
const ARRIVING = { kind: 'file', uploadId: UP, name: 'big.mov', type: 'video/quicktime', size: 900 };
const ANN = { id: 'person_ann' };
const BEN = { id: 'person_ben' };
const filesOf = (store, t, id) => store.state.items[t.id].find((i) => i.id === id).attachments;
const callsFor = (adapter, se) => adapter.calls.filter((c) => c.sessionId === se.id);
const request = (body, uploadId = UP) =>
  Object.assign(Readable.from([Buffer.from(body)]), { headers: { 'x-filename': 'file.mov', 'content-type': 'video/quicktime', 'x-upload-id': uploadId } });
/** Uploads as POST /api/files does, for one person. */
const uploads = (rt, store) => {
  const blobs = new Blobs(tempDir('pb-upload-owner-'));
  return (body, by, id = UP) =>
    upload(/** @type {any} */ (request(body, id)), { blobs, store, statfs: async () => ({ bsize: 4096, bavail: 1e9 }), uploads: rt.uploads, by });
};

test('#2064 nobody else’s upload can become a message’s file, or end its wait, by using its id', async () => {
  const { rt, store, t } = setup();
  const send = uploads(rt, store);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] }, ANN);
  await send('not Ann’s file', BEN.id);
  assert.equal(filesOf(store, t, item.id)[0].upload, 'arriving', 'Ann’s message still waits for her own');
  const mine = await send('Ann’s file', ANN.id);
  assert.equal(filesOf(store, t, item.id)[0].fileId, mine.id);
  await settle(rt);
});

test('#2064 a second request with an id that’s in use changes nothing, whoever sends it', async () => {
  const { rt, store, t } = setup();
  assert.equal(rt.uploads.begin(UP, ANN.id), true);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] }, ANN);
  await uploads(rt, store)('a second tab', ANN.id);
  assert.equal(filesOf(store, t, item.id)[0].upload, 'arriving');
  rt.uploads.failed(UP, 'gone');
  await settle(rt);
});

test('#2064 naming someone else’s upload in a message doesn’t get its file', async () => {
  const { rt, store, t } = setup();
  await uploads(rt, store)('Ann’s file', ANN.id);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] }, BEN);
  const [a] = filesOf(store, t, item.id);
  assert.deepEqual([a.upload, a.fileId], ['failed', undefined]);
  await settle(rt);
});

test('#2064 an upload given up as never begun is the file after all, for a message sent once it begins', async (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, store, t } = setup();
  rt.sendMessage(t.id, { text: '@beta first try', attachments: [ARRIVING] }, ANN);
  tt.mock.timers.tick(rt.uploads.unseenMs);
  tt.mock.timers.reset();
  const file = await uploads(rt, store)('Ann’s file', ANN.id);
  const { item } = rt.sendMessage(t.id, { text: '@beta again', attachments: [ARRIVING] }, ANN);
  assert.equal(filesOf(store, t, item.id)[0].fileId, file.id);
  await settle(rt);
});

test('#2064 a refused message leaves no wait behind, so its upload isn’t failed under the message sent again', (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, t } = setup();
  rt.placement.refuseUnregisteredSend = () => {
    throw Object.assign(new Error('no'), { status: 409 });
  };
  assert.throws(() => rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] }, ANN), /no/);
  assert.equal(rt.uploads.uploads.size, 0);
});

/** Ids as two pages make them: each names its page’s line. */
const inLine = (page, n) => `up_${page.repeat(12)}_${String(n).repeat(16)}`;

test('#2064 a file waits behind another from its own page, and not behind one from another tab', async (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, store, t } = setup();
  const send = (id) => rt.sendMessage(t.id, { text: '@beta read this', attachments: [{ ...ARRIVING, uploadId: id }] }, ANN).item.id;
  rt.uploads.begin(inLine('a', 1), ANN.id);
  const behind = send(inLine('a', 2));
  const closed = send(inLine('b', 1));
  tt.mock.timers.tick(rt.uploads.unseenMs);
  assert.equal(filesOf(store, t, behind)[0].upload, 'arriving', 'its page is still sending the one before it');
  assert.equal(filesOf(store, t, closed)[0].upload, 'failed', 'a closed tab’s file doesn’t wait for what other tabs send');
  rt.uploads.failed(inLine('a', 1), 'gone');
  tt.mock.timers.tick(rt.uploads.unseenMs - 1);
  assert.equal(filesOf(store, t, behind)[0].upload, 'arriving', 'waited for afresh once that one ends');
  tt.mock.timers.tick(1);
  assert.equal(filesOf(store, t, behind)[0].upload, 'failed');
  tt.mock.timers.reset();
  await settle(rt);
});

test('#2064 stopping a file that hasn’t begun settles it at once and wakes the agent, for its own person alone', async () => {
  const { rt, store, adapter, t, beta } = setup();
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] }, ANN);
  assert.throws(() => rt.uploads.stopped(UP, BEN.id), /isn’t one of yours/);
  assert.equal(filesOf(store, t, item.id)[0].upload, 'arriving', 'not for someone else');
  rt.uploads.stopped(UP, ANN.id);
  assert.match(filesOf(store, t, item.id)[0].error, /stopped/);
  await settle(rt);
  assert.equal(callsFor(adapter, beta).length, 1);
});

test('#2064 a restart settles every file still arriving, of a message no agent waits for too', async () => {
  const { rt, store, t, beta } = setup();
  rt.uploads.begin(UP);
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  const [entry] = rt.delivery.waiting(beta.id);
  rt.cancelQueued(t.id, entry.id);
  rt.uploads.restarted();
  assert.match(filesOf(store, t, item.id)[0].error, /Postbox restarted/);
  await settle(rt);
});

test('#2064 an agent given a later message is told an earlier one waits for its file', async () => {
  const { rt, adapter, t, beta } = setup();
  rt.uploads.begin(UP);
  rt.sendMessage(t.id, { text: '@beta build what this file says', attachments: [ARRIVING] });
  rt.sendMessage(t.id, { text: '@beta use TypeScript, and start' });
  await settle(rt);
  assert.match(formatMessage(callsFor(adapter, beta)[0].message), /sent you a message whose file is still uploading: big\.mov/);
  rt.uploads.failed(UP, 'gone');
  await settle(rt);
});

test('#2064 the server’s own error isn’t shown on the message, or given to the agent', async () => {
  const { rt, store, t } = setup();
  const { item } = rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  const blobs = /** @type {any} */ ({ dir: '/nowhere', putStream: async () => Promise.reject(new Error('EIO: i/o error, open ‘/secret/path’')) });
  await assert.rejects(upload(/** @type {any} */ (request('x')), { blobs, store, uploads: rt.uploads }), /EIO/);
  assert.equal(filesOf(store, t, item.id)[0].error, 'Postbox couldn’t store the file. Attach the file again.');
  await settle(rt);
});

/** Postbox itself, in memory, with one mock agent, for what a Retry after a failed save does. */
async function postbox() {
  process.env.POSTBOX_BACKENDS = 'mock';
  const { start } = await import('../server/index.mjs');
  const { fakeRequest, NAVIGATION } = await import('./fake-http.mjs');
  const arrange = await import('./arrange.mjs');
  const dir = tempDir('pb-upload-outage-');
  const port = 45_872;
  const app = await start(/** @type {any} */ ({ port, dataDir: dir, fresh: true, demo: false, quiet: true, claudeHome: dir, listen: false, hosts: null }));
  const call = (r) => fakeRequest(app.handle, { host: `127.0.0.1:${port}`, ...r });
  const given = [];
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async deliver(_se, message, ctx) {
      given.push(formatMessage(message));
      ctx.text('ok');
    },
  });
  app.store.emit('project', { id: 'p', name: 'Outage', folder: dir });
  const p = app.rt.createPersona({ handle: 'builder', backend: 'mock' });
  const t = app.rt.createThread({ projectId: 'p', title: 'Outage', personaIds: [p.id] });
  const cookie = (await call({ path: '/', headers: NAVIGATION })).headers['set-cookie'].split(';')[0];
  return { ...app, t, given, retry: () => call({ method: 'POST', path: '/api/store/retry', headers: { cookie } }) };
}

for (const how of ['landed', 'failed'])
  test(`#2064 an upload that ${how} while Postbox couldn’t save is settled by Retry, and the agent never reads it as uploading`, async () => {
    const { rt, store, t, given, retry, close } = await postbox();
    rt.uploads.begin(UP);
    const { item } = rt.sendMessage(t.id, { text: 'read it', attachments: [ARRIVING] });
    await store.flush();
    store.fail(eio());
    const file = { id: 'fi_1', name: 'big.mov', size: 900, type: 'video/quicktime', sha256: 'ab'.repeat(32), at: 1 };
    if (how === 'landed') {
      store.emit('file', file);
      rt.uploads.landed(UP, file);
    } else rt.uploads.failed(UP, 'The upload stopped.');
    await retry();
    for (let i = 0; i < 400 && !given.length; i++) await new Promise((ok) => setTimeout(ok, 5));
    assert.equal(filesOf(store, t, item.id)[0].upload, 'failed');
    assert.equal(given.length, 1);
    assert.match(given[0], how === 'landed' ? /couldn’t save the file when it arrived/ : /The upload stopped\./);
    await close();
  });
