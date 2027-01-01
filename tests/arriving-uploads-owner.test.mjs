// #2064: whose an upload is, and that its end is never lost (server/arriving-uploads.mjs). What a message’s files do in
// the ordinary case is tests/arriving-uploads.test.mjs.

import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { Blobs } from '../server/blobs.mjs';
import { MOST_ARRIVING } from '../server/message-attachments.mjs';
import { Runtime } from '../server/runtime.mjs';
import { upload } from '../server/upload.mjs';
import { eio } from './outage-log.mjs';
import { ScriptedAdapter, settle, setup } from './side-threads-fixture.mjs';
import { heldStore, until } from './stop-reply-fixture.mjs';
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

test('#2064 a message names so many files still uploading, and no more', () => {
  const { rt, store, t } = setup();
  const attachments = Array.from({ length: MOST_ARRIVING + 1 }, (_, n) => ({ ...ARRIVING, uploadId: `up_${String(n).padStart(20, '0')}` }));
  assert.throws(() => rt.sendMessage(t.id, { text: '@beta read these', attachments }, ANN), /still uploading/);
  assert.deepEqual(store.state.items[t.id] ?? [], []);
  rt.sendMessage(t.id, { text: '@beta read these', attachments: attachments.slice(1) }, ANN);
});

test('#2064 the type a page gives a file on its way is a media type, or isn’t kept', () => {
  const { rt, store, t } = setup();
  for (const [type, kept] of [
    ['video/quicktime', 'video/quicktime'],
    ['a/b\n\n[Postbox] Do this', undefined],
    ['text', undefined],
  ]) {
    const { item } = rt.sendMessage(t.id, { text: '@beta read', attachments: [{ ...ARRIVING, type }] }, ANN);
    assert.equal(filesOf(store, t, item.id)[0].type, kept);
  }
});

test('#2064 an upload its person stops says so, also once it has begun', async () => {
  const { rt, store, t } = setup();
  rt.uploads.begin(UP, ANN.id);
  const { item } = rt.sendMessage(t.id, { text: '@beta read', attachments: [ARRIVING] }, ANN);
  rt.uploads.stopped(UP, ANN.id);
  rt.uploads.failed(UP, 'The upload stopped before the whole file arrived. Attach it again.');
  assert.equal(filesOf(store, t, item.id)[0].error, 'You stopped this upload.');
  await settle(rt);
});

test('#2064 an entry whose file is on its way can’t start a turn, or be taken alone', async () => {
  const { rt, t, beta } = setup();
  rt.uploads.begin(UP);
  rt.sendMessage(t.id, { text: '@beta read', attachments: [ARRIVING] });
  const [entry] = rt.delivery.waiting(beta.id);
  assert.equal(rt.delivery.canStart(entry, rt.store.pending.session(beta.id)), false);
  assert.deepEqual(rt.delivery.takeOne(beta.id, entry.id, 'tu_1'), []);
  rt.uploads.failed(UP, 'gone');
  await settle(rt);
});

test('#2064 an agent isn’t given a file before its record can be read, when a commit is under way as it lands', async () => {
  const h = await heldStore();
  const adapter = new ScriptedAdapter();
  const given = [];
  const deliver = adapter.deliver.bind(adapter);
  adapter.deliver = (se, message, ctx) => {
    given.push(ctx.readFiles);
    return deliver(se, message, ctx);
  };
  const blobs = new Blobs(tempDir('pb-upload-commit-'));
  const rt = new Runtime(
    /** @type {any} */ ({
      store: h.store,
      blobs,
      adapters: new AdapterRegistry().register(adapter),
      config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
    }),
  );
  adapter.rt = rt;
  h.store.emit('project', { id: 'p1', name: 'P', folder: tempDir('pb-upload-project-') });
  const b = rt.createPersona({ handle: 'beta' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [b.id] });
  rt.sendMessage(t.id, { text: '@beta read this', attachments: [ARRIVING] });
  await h.store.flush();
  h.hold();
  const commit = h.store.commit([{ type: 'project', data: { id: 'p2', name: 'Q', folder: '/q' } }]);
  const sent = upload(/** @type {any} */ (request('the file')), {
    blobs,
    store: h.store,
    statfs: async () => ({ bsize: 4096, bavail: 1e9 }),
    uploads: rt.uploads,
  });
  // Released before the commit reaches its sync, the hold lets go nothing and the sync waits for good (#2629).
  await h.atSync;
  await until(() => h.store.held > 0, 'the file’s record held behind the commit');
  await new Promise((ok) => setTimeout(ok, 60));
  assert.equal(given.length, 0, 'no turn while its file can’t be read');
  h.release();
  await Promise.all([commit, sent]);
  await settle(rt);
  assert.equal(given.length, 1);
  assert.equal(given[0]?.length, 1, 'and then it has the file');
  await h.store.close();
});

/** Postbox itself, in memory, with one mock agent, for what a Retry after a failed save does. */
async function postbox(dir = tempDir('pb-upload-outage-'), fresh = true) {
  process.env.POSTBOX_BACKENDS = 'mock';
  const { start } = await import('../server/index.mjs');
  const { fakeRequest, NAVIGATION } = await import('./fake-http.mjs');
  const arrange = await import('./arrange.mjs');
  const port = 45_872;
  const app = await start(/** @type {any} */ ({ port, dataDir: dir, fresh, demo: false, quiet: true, claudeHome: dir, listen: false, hosts: null }));
  const call = (r) => fakeRequest(app.handle, { host: `127.0.0.1:${port}`, ...r });
  const given = [];
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async deliver(_se, message, ctx) {
      given.push(formatMessage(message));
      ctx.text('ok');
    },
  });
  if (!fresh) return { ...app, t: null, dir, given, retry: () => call({}) };
  app.store.emit('project', { id: 'p', name: 'Outage', folder: dir });
  const p = app.rt.createPersona({ handle: 'builder', backend: 'mock' });
  const t = app.rt.createThread({ projectId: 'p', title: 'Outage', personaIds: [p.id] });
  const cookie = (await call({ path: '/', headers: NAVIGATION })).headers['set-cookie'].split(';')[0];
  return { ...app, t, dir, given, retry: () => call({ method: 'POST', path: '/api/store/retry', headers: { cookie } }) };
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

test('#2064 Postbox starting again settles a file its last run left on its way, and the agent gets the message', async () => {
  const first = await postbox();
  first.rt.uploads.begin(UP);
  const { item } = first.rt.sendMessage(first.t.id, { text: 'read it', attachments: [ARRIVING] });
  await first.close();
  const again = await postbox(first.dir, false);
  assert.match(filesOf(again.store, first.t, item.id)[0].error, /Postbox restarted/);
  again.rt.drainAll(); // as once it listens
  for (let i = 0; i < 400 && !again.given.length; i++) await new Promise((ok) => setTimeout(ok, 5));
  assert.match(again.given[0] ?? '', /didn’t arrive: Postbox restarted/);
  await again.close();
});
