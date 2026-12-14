// #2064: how long a message waits for files that never come (server/arriving-uploads.mjs). Whose an upload is, and that
// its end is never lost, are tests/arriving-uploads-owner.test.mjs’s.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settle, setup } from './side-threads-fixture.mjs';

const UP = 'up_aaaaaaaaaaaaaaaaaaaa';
const ARRIVING = { kind: 'file', uploadId: UP, name: 'big.mov', type: 'video/quicktime', size: 900 };
const ANN = { id: 'person_ann' };
const BEN = { id: 'person_ben' };
/** Ids as two pages make them: each names its page’s line. */
const inLine = (page, n) => `up_${page.repeat(12)}_${String(n).repeat(16)}`;
const filesOf = (store, t, id) => store.state.items[t.id].find((i) => i.id === id).attachments;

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

test('#2064 a message whose page closed waits a minute in all, however many files it had', async (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, store, t } = setup();
  rt.uploads.begin(inLine('a', 0), ANN.id);
  const attachments = [0, 1, 2, 3, 4, 5].map((n) => ({ ...ARRIVING, uploadId: inLine('a', n) }));
  const { item } = rt.sendMessage(t.id, { text: '@beta read these', attachments }, ANN);
  rt.uploads.failed(inLine('a', 0), 'the page closed');
  tt.mock.timers.tick(rt.uploads.unseenMs);
  assert.ok(filesOf(store, t, item.id).every((a) => a.upload === 'failed'));
  tt.mock.timers.reset();
  await settle(rt);
});

test('#2064 files that are given up together are written into their message once', async (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, store, t } = setup();
  const attachments = [1, 2, 3, 4].map((n) => ({ ...ARRIVING, uploadId: `up_${String(n).repeat(12)}_${String(n).repeat(16)}` }));
  const { item } = rt.sendMessage(t.id, { text: '@beta read these', attachments }, ANN);
  let writes = 0;
  store.subscribe((ev) => {
    if (ev.type === 'item.patch' && ev.data.id === item.id && ev.data.patch.attachments) writes++;
  });
  tt.mock.timers.tick(rt.uploads.unseenMs);
  assert.ok(filesOf(store, t, item.id).every((a) => a.upload === 'failed'));
  assert.equal(writes, 1);
  tt.mock.timers.reset();
  await settle(rt);
});

test('#2064 a file its page can’t send ends its wait with that reason, while other files go on', async () => {
  const { rt, store, t } = setup();
  rt.uploads.begin(inLine('a', 1), ANN.id);
  const { item } = rt.sendMessage(t.id, { text: '@beta read', attachments: [{ ...ARRIVING, uploadId: inLine('a', 2) }] }, ANN);
  rt.uploads.stopped(inLine('a', 2), ANN.id, 'unsent');
  assert.match(filesOf(store, t, item.id)[0].error, /couldn’t be sent/);
  await settle(rt);
});

test('#2064 an ended upload is forgotten after a while', (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt } = setup();
  rt.uploads.begin(UP, ANN.id);
  rt.uploads.failed(UP, 'gone');
  assert.equal(rt.uploads.uploads.size, 1);
  tt.mock.timers.tick(10 * 60_000);
  assert.equal(rt.uploads.uploads.size, 0);
});

test('#2064 one person’s wait isn’t held by another’s upload, whatever its id says', async (tt) => {
  tt.mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, store, t } = setup();
  rt.uploads.begin(inLine('a', 1), BEN.id);
  const { item } = rt.sendMessage(t.id, { text: '@beta read', attachments: [{ ...ARRIVING, uploadId: inLine('a', 2) }] }, ANN);
  tt.mock.timers.tick(rt.uploads.unseenMs);
  assert.equal(filesOf(store, t, item.id)[0].upload, 'failed');
  tt.mock.timers.reset();
  await settle(rt);
});
