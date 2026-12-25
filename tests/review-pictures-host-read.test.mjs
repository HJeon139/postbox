// A review’s pictures from read_message reach an agent on a host (#2581): Postbox’s reply to the host’s call carries
// them (server/remote/turns-tools.mjs), the protocol takes them within REVIEW_PICTURES (shared/remote-protocol-parts.mjs,
// checkImages), and the daemon’s broker hands them to the shim that asked (broker-tools.mjs, onReply). The shim’s own
// part, the image content it gives the harness, is tests/integration/remote-shim-images.test.mjs’s.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutPictures } from '../server/remote/host/broker-pictures.mjs';
import { snapshotOf } from '../server/remote/turns-snapshot.mjs';
import { onTool } from '../server/remote/turns-tools.mjs';
import { validateMessage } from '../shared/remote-protocol.mjs';
import { png } from './png.mjs';
import { connectShim, makeBroker, makeHome, until } from './remote-broker-fixtures.mjs';
import { room } from './review-pictures-room.mjs';

const PICTURE = png(40, 30).toString('base64');

test('a hosted read_message’s reply carries the review’s pictures, and the protocol takes them', async () => {
  // alpha reads gamma’s review, which no turn of its carried: a read gives no picture its reader has.
  const f = await room(undefined, undefined, { author: 'gamma' });
  // The transport alone: the tools answer as they do for a turn here, whatever server/review-pictures.mjs decides for one on a host.
  const toolsFor = f.rt.toolsFor.bind(f.rt);
  f.rt.toolsFor = (/** @type {string} */ id, /** @type {any} */ turn, /** @type {any} */ o) => toolsFor(id, turn && { ...turn, remote: undefined }, o);
  /** @type {any[]} */
  const replies = [];
  await f.during('alpha', async () => {
    const turn = f.rt.turns.get(f.sa.id);
    const rts = {
      rt: f.rt,
      needed: new Map([['h1', { link: { send: (/** @type {any} */ msg) => replies.push(msg) > 0 } }]]),
      applying: new Set(),
      byTurn: new Map([['ht_read', { sessionId: f.sa.id, rt: { ...turn, remote: { hostId: 'h1' } } }]]),
    };
    // The daemon says its shim and this Postbox take a reply’s pictures (`features`): the tool’s images.
    await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht_read', id: 'call_1', name: 'read_message', args: { id: 'viz' }, images: true });
    // One that doesn’t (an older daemon or shim) never gets a field it would refuse.
    await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht_read', id: 'call_2', name: 'read_message', args: { id: 'viz' } });
  });
  assert.equal(replies.length, 2);
  assert.equal(replies[1].images, undefined, 'none to a daemon or shim that didn’t say it takes them');
  assert.equal(replies[0].type, 'reply');
  assert.equal(replies[0].ok, true);
  assert.deepEqual(
    replies[0].images?.map((/** @type {any} */ i) => [i.name, i.mimeType]),
    [['chart.png', 'image/png']],
  );
  const checked = validateMessage('postbox-to-daemon', replies[0]);
  assert.ok(checked.ok, checked.ok ? '' : checked.error);
});

test('the protocol refuses a reply’s pictures past REVIEW_PICTURES or of a kind no model takes', () => {
  const reply = (/** @type {any[]} */ images) =>
    /** @type {any} */ (validateMessage('postbox-to-daemon', { type: 'reply', turn: 't1', id: 'c1', ok: true, text: 'x', images }));
  const one = { name: 'a.png', mimeType: 'image/png', data: PICTURE };
  assert.equal(reply([one]).ok, true);
  assert.match(reply(Array.from({ length: 9 }, () => one)).error, /reply\.images has 9 entries; the limit is 8/);
  assert.match(reply([{ ...one, mimeType: 'image/svg+xml' }]).error, /mimeType must be one of/);
  assert.match(reply([{ ...one, data: 'not base64!' }]).error, /base64/);
  const big = Buffer.alloc(1_400_000).toString('base64');
  assert.match(reply([1, 2].map(() => ({ ...one, data: big }))).error, /over 2621440 bytes in all/);
});

/** A read’s answer with its picture, as Postbox gives it (server/review-picture-reads.mjs, givenLines). */
const READ = 'The review.\n[Postbox] The pictures of revision 1 follow, each after its name: chart.png.';
/** That answer given again without its picture (broker-pictures.mjs, withoutPictures): the line that said it follows is replaced. */
const AGAIN =
  'The review.\n[Postbox] This answer is given again without its pictures (chart.png): they went only with its first delivery, which may not have reached you. read_message { id: "viz", pictures: ["chart.png"] } returns them with its answer.';
/** And to a connection of its shim that doesn’t take pictures. */
const PLAIN =
  'The review.\n[Postbox] This answer came without its pictures (chart.png): this connection to Postbox on the host doesn’t carry pictures in a tool’s answer. read_message { id: "viz" } again says how they reach you.';

test('the broker gives a read’s pictures to the shim that asked, and a call sent again gets text that says they didn’t come', async () => {
  const h = makeHome();
  try {
    h.turn('t1');
    const k = makeBroker(h, { driverImages: () => true });
    const s = connectShim(k.b, 't1');
    await s.next('welcome');
    s.send('features', { images: true });
    s.send('call', { id: 'c1', name: 'read_message', args: { id: 'viz' } });
    await until(() => k.sent.length, 'the tool');
    assert.equal(k.sent[0].images, true, 'Postbox hears the shim takes them');
    const images = [{ name: 'chart.png', mimeType: 'image/png', data: PICTURE }];
    assert.deepEqual((await k.post('reply', { turn: 't1', id: 'c1', ok: true, text: READ, images })).errors, []);
    assert.deepEqual(await s.next('result', (m) => m.id === 'c1'), { type: 'result', id: 'c1', ok: true, text: READ, images });
    // Sent again by a shim that missed it: the kept text, which names the pictures that didn’t come and the read that has them.
    const s2 = connectShim(k.b, 't1');
    await s2.next('welcome');
    assert.deepEqual(await s2.call('c1', 'read_message', { id: 'viz' }), { type: 'result', id: 'c1', ok: true, text: AGAIN });
  } finally {
    await h.done();
  }
});

test('a shim that never said it takes pictures gets none: its call isn’t marked, and a reply’s pictures become a note', async () => {
  const h = makeHome();
  try {
    h.turn('t1');
    const k = makeBroker(h, { driverImages: () => true });
    const s = connectShim(k.b, 't1');
    await s.next('welcome');
    s.send('call', { id: 'c1', name: 'read_message', args: { id: 'viz' } });
    await until(() => k.sent.length, 'the tool');
    assert.equal(k.sent[0].images, undefined, 'an older shim’s call asks for no pictures');
    const images = [{ name: 'chart.png', mimeType: 'image/png', data: PICTURE }];
    await k.post('reply', { turn: 't1', id: 'c1', ok: true, text: READ, images });
    assert.deepEqual(await s.next('result', (m) => m.id === 'c1'), { type: 'result', id: 'c1', ok: true, text: PLAIN });
  } finally {
    await h.done();
  }
});

test('a Postbox that never said it takes pictures gets no marked call, whatever its shim takes', async () => {
  const h = makeHome();
  try {
    h.turn('t1');
    const k = makeBroker(h);
    const s = connectShim(k.b, 't1');
    await s.next('welcome');
    s.send('features', { images: true });
    s.send('call', { id: 'c1', name: 'read_message', args: { id: 'viz' } });
    await until(() => k.sent.length, 'the tool');
    assert.equal(k.sent[0].images, undefined);
  } finally {
    await h.done();
  }
});

test('a reply’s or a result’s pictures must be canonical base64: the bits its padding leaves unused are 0', () => {
  const one = (/** @type {string} */ data) => [{ name: 'a.png', mimeType: 'image/png', data }];
  for (const [channel, type, base] of /** @type {const} */ ([
    ['postbox-to-daemon', 'reply', { turn: 't1', id: 'c1', ok: true, text: 'x' }],
    ['daemon-to-shim', 'result', { id: 'c1', ok: true, text: 'x' }],
  ])) {
    const check = (/** @type {string} */ data) => /** @type {any} */ (validateMessage(channel, { type, ...base, images: one(data) }));
    assert.equal(check('QQ==').ok, true, `${type}: “A”, as every encoder writes it`);
    assert.equal(check('QUI=').ok, true);
    assert.match(check('QR==').error, /canonical base64/, `${type}: “A” spelled with bits its padding leaves unused`);
    assert.match(check('QUJ=').error, /canonical base64/);
  }
});

test('a review read on the host while Postbox is away names its pictures and how its agent has them', async () => {
  /** The review’s text in the host’s snapshot for beta, on a backend with these capabilities. @param {any} caps */
  const offline = async (caps) => {
    const f = await room(undefined, caps);
    const snap = snapshotOf(/** @type {any} */ ({ rt: f.rt }), f.rt.s.sessions[f.sb.id]);
    return snap.threads.flatMap((/** @type {any} */ t) => t.items).find((/** @type {any} */ i) => i.blockId === 'viz').text;
  };
  assert.match(
    await offline(undefined),
    /\[Postbox\] This review’s pictures \(chart\.png\) didn’t come with this read: Postbox isn’t connected to this host\. Once it is, read_message \{ id: "it_\w+" \} again returns them with its answer\.$/,
  );
  // A backend that sees no picture in a tool’s answer (Codex, Kiro) never has them from a read on a host.
  const files = await offline({ promptImages: 'files' });
  assert.match(
    files,
    /didn’t come with this read: Postbox isn’t connected to this host\. Your backend sees no picture in a tool’s answer, so no read on this host carries them; once Postbox is connected, read_message \{ id: "it_\w+" \} again says how they come\.$/,
  );
  assert.doesNotMatch(files, /returns them/);
});

/** A host turn of alpha’s whose daemon and shim carry a reply’s pictures; each call’s reply is pushed to `sent`. @param {any} f @param {any[]} sent */
function hostWithImages(f, sent) {
  const turn = f.rt.turns.get(f.sa.id);
  const rts = {
    rt: f.rt,
    needed: new Map([['h1', { link: { send: (/** @type {any} */ msg) => sent.push(msg) > 0 } }]]),
    applying: new Set(),
    byTurn: new Map([['ht_lost', { sessionId: f.sa.id, rt: { ...turn, remote: { hostId: 'h1' } } }]]),
  };
  let n = 0;
  return (/** @type {any} */ args) =>
    onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht_lost', id: `lost_${++n}`, name: 'read_message', args: { id: 'viz', ...args }, images: true });
}

test('#2581 a hosted reply whose pictures never reached the agent: the replay names the read that gives them, and it does', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  const sent = /** @type {any[]} */ ([]);
  await f.during('alpha', async () => {
    const read = hostWithImages(f, sent);
    await read({});
    assert.equal(sent[0].images?.length, 1, 'the first reply carried the picture');
    // The shim lost that reply; the daemon gives its kept text again, which says how to get the pictures.
    const kept = withoutPictures(sent[0].text, ['chart.png'], 'viz', { again: true });
    assert.match(kept, /read_message \{ id: "viz", pictures: \["chart\.png"\] \} returns them with its answer\./);
    // A fresh plain read gives none: the first one’s pictures count as given. The one the replay names gives them.
    await read({});
    assert.equal(sent[1].images, undefined);
    await read({ pictures: ['chart.png'] });
    assert.equal(sent[2].images?.length, 1, 'the named read gives the picture again');
  });
});

test('#2581 a hosted read whose ask couldn’t be saved still carries its pictures, as a read here does', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  const sent = /** @type {any[]} */ ([]);
  const image = { name: 'chart.png', mimeType: 'image/png', data: PICTURE };
  const toolsFor = f.rt.toolsFor.bind(f.rt);
  f.rt.toolsFor = (/** @type {string} */ id, /** @type {any} */ turn, /** @type {any} */ o) => ({
    ...toolsFor(id, turn, o),
    read_message: async () => ({ ok: true, message: 'The review.', images: [image], saves: true }),
  });
  const flush = f.rt.store.flush.bind(f.rt.store);
  await f.during('alpha', async () => {
    f.rt.store.flush = () => Promise.reject(new Error('The disk is full.'));
    try {
      await hostWithImages(f, sent)({});
    } finally {
      f.rt.store.flush = flush;
    }
  });
  assert.match(sent[0].text, /Postbox couldn’t save what this read asked for/);
  assert.deepEqual(sent[0].images, [image]);
});
