// The verdict’s flag for a picture a turn or a read didn’t carry (designs/architecture/review-pictures.md, “The
// verdict’s flag”). One named with the path of a copy the turn may open (of a kind no model takes, larger than a turn
// carries, or past what a model takes of one) was given as a file to open: files-given. One only named, with no file
// its reader can open (no size recorded, or on a host), wasn’t received: not-received. Its session keeps the two apart
// (the record’s filed and named), so neither is sent or asked for again.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onTool } from '../server/remote/turns-tools.mjs';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { room, sized } from './review-pictures-room.mjs';

/**
 * A read_message from a host turn of se’s, whose daemon and shim carry a tool’s pictures, as onTool answers it.
 * @param {any} f @param {any} se @returns {Promise<{ text: string, images?: { name: string }[] }>}
 */
async function hostRead(f, se) {
  /** @type {any} */
  let wire;
  const rt = { ...f.rt.turns.get(se.id), remote: { hostId: 'h1' } };
  const link = { send: (/** @type {any} */ m) => (wire = m) && true };
  const rts = { rt: f.rt, needed: new Map([['h1', { link }]]), applying: new Set(), byTurn: new Map([['ht', { sessionId: se.id, rt }]]) };
  await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht', id: 'c1', name: 'read_message', args: { id: 'viz' }, images: true });
  assert.equal(wire.ok, true, wire.text);
  return wire;
}

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');

const entryOf = (/** @type {any} */ f, /** @type {string} */ handle) => (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === handle).at(-1);
const recordOf = (/** @type {any} */ f, /** @type {any} */ se) => f.rt.store.pending.session(se.id).reviewPictures?.[f.item().id];
/** Whether a turn’s context lets its agent read this path, by a rule of its own. @param {any} ctx @param {string} path */
const mayOpen = (ctx, path) => (ctx.readFiles ?? []).includes(path);

/**
 * beta approves in the turn that asked it, which carried chart.png and named the other, or gives `args` instead, or
 * with null says nothing on the review. @param {Record<string, Buffer>} figures @param {any} [args]
 */
async function approvedWith(figures, args = { verdict: 'approve' }) {
  const f = await room(figures, undefined, {
    before: (adapter, { rt, sb }) =>
      adapter.queue('beta', async (/** @type {any} */ c) => {
        const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_block', arguments: { blockId: 'viz', ...args } } };
        const { handleMcp } = await import('../server/mcp.mjs');
        if (args) {
          const out = await handleMcp(rt, sb.id, call, new URL(c.mcpUrl).searchParams.get('turn'));
          assert.equal(out.result.isError, false, out.result.content[0].text);
        }
        c.text('Approved.');
      }),
  });
  const entry = (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1);
  const record = f.rt.store.pending.session(f.sb.id).reviewPictures?.[f.item().id];
  return { f, entry, record, left: f.asked().message.pictures?.left ?? [] };
}

for (const [why, name, bytes] of /** @type {const} */ ([
  ['kind', 'plan.svg', SVG],
  ['whole', 'big.png', sized(3_000_000)],
  ['large', 'wide.png', png(8001, 4)],
])) {
  test(`#2731 a picture named with a file its turn may open (why: ${why}) was given as a file: the verdict records files-given`, async () => {
    const { f, entry, record, left } = await approvedWith({ 'chart.png': png(40, 30), [name]: bytes });
    assert.deepEqual(
      left.map((/** @type {any} */ l) => [l.name, l.why, typeof l.path]),
      [[name, why, 'string']],
      'the turn named it, with why and the path to open',
    );
    assert.equal(mayOpen(f.asked().ctx, left[0].path), true, 'and let its agent open that path');
    assert.equal(entry.verdict, 'approve', 'the verdict stands');
    assert.equal(entry.pictures, 'files-given');
    assert.deepEqual(record.names, ['chart.png'], 'names: what came as an image');
    assert.deepEqual(record.filed, [name], 'filed: what it was given as a file to open');
    assert.equal(record.named, undefined, 'named: nothing it was only told of');
  });
}

test('#2731 a picture only named, with no file to open (no size recorded), isn’t received: the verdict records not-received', async () => {
  // The review recorded no size for the PNG, so it can’t be told a picture a model takes, and gets no file either.
  const f = await room({ 'chart.png': png(40, 30) }, undefined, { author: 'gamma' });
  const it = f.item();
  arrange.setItem(f.rt, f.t.id, it.id, { files: it.files.map((/** @type {any} */ x) => ({ ...x, width: undefined, height: undefined })) });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const read = await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
    assert.match(read.result.content[0].text, /Couldn’t be read as a picture: chart\.png/);
    const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Approved.');
  });
  assert.equal(entryOf(f, 'alpha').pictures, 'not-received');
  assert.deepEqual(recordOf(f, f.sa).named, [{ name: 'chart.png', why: 'undecodable' }]);
});

test('#2731 on a host, where a picture no read carries has no file either, the verdict records not-received', async () => {
  const f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG }, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const read = await hostRead(f, f.sa);
    assert.deepEqual(
      read.images?.map((i) => i.name),
      ['chart.png'],
      'the PNG came in the answer',
    );
    assert.match(read.text, /Not sent, as models take only PNG, JPEG, GIF and WebP: plan\.svg\. Postbox has no route/);
    const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Approved.');
  });
  assert.equal(entryOf(f, 'alpha').pictures, 'not-received');
  const record = recordOf(f, f.sa);
  assert.deepEqual([record.names, record.filed, record.named], [['chart.png'], undefined, [{ name: 'plan.svg', why: 'kind' }]]);
});

test('#2731 a read that names a picture with a file its turn may open gave it as a file: its verdict in that turn records files-given', async () => {
  // gamma shows it; alpha isn’t asked, so only its read gives anything: the PNG as an image, the SVG by its copy’s path.
  const f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG }, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const read = await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
    assert.match(read.result.content[0].text, /- plan\.svg: \//);
    const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Approved.');
  });
  assert.equal(entryOf(f, 'alpha').pictures, 'files-given');
  const record = recordOf(f, f.sa);
  assert.deepEqual([record.names, record.filed, record.named], [['chart.png'], ['plan.svg'], undefined]);
});

test('#2731 in a later turn, a picture given as a file before is still files-given, and isn’t sent or named again', async () => {
  // Its first turn says nothing on the review, so the review still waits on its word in the next.
  const { f } = await approvedWith({ 'chart.png': png(40, 30), 'plan.svg': SVG }, null);
  await f.during('beta', async (/** @type {any} */ c) => {
    const out = await f.mcp(c, f.sb, 'review_block', { blockId: 'viz', verdict: 'request_changes', comments: [{ line: 1, text: 'Smaller, please.' }] });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Asked.');
  });
  const later = f.turnsOf('beta').at(-1);
  assert.notEqual(later, f.asked(), 'a second turn ran');
  assert.equal(later.message.pictures, undefined, 'it carried and named nothing: the session has both');
  const entry = (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1);
  assert.equal(entry.verdict, 'request_changes');
  assert.equal(entry.pictures, 'files-given');
});

test('#2731 a host turn’s batch names an SVG with no file, so none of it counts as a file to open', async () => {
  const { withTurnPictures } = await import('../server/review-pictures.mjs');
  const f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG });
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  const turn = { id: 'tn_host', threadId: f.t.id };
  const ctx = { pathOf: () => null, readFiles: [] };
  const adapter = { capabilities: { promptImages: 'parts', images: true } };
  const out = await withTurnPictures(f.rt, f.rt.s.sessions[f.sb.id], turn, { kind: 'user', text: 'Go.' }, ctx, { adapter, hostId: 'h1' });
  assert.deepEqual(
    out.pictures.left.map((/** @type {any} */ l) => [l.name, l.why, l.path]),
    [['plan.svg', 'kind', undefined]],
  );
  const held = recordOf(f, f.sb).held.find((/** @type {any} */ h) => h.turn === 'tn_host');
  assert.deepEqual([held.carried, held.omitted, held.opens], [['chart.png'], [{ name: 'plan.svg', why: 'kind' }], undefined]);
});
