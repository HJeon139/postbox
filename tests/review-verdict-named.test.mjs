// #2581, round 13: a picture a turn or a read only named, with why it can’t come (of a kind no model takes, larger than
// a turn carries, past what a model takes of one, or with no size recorded), isn’t one the reviewer received. Its
// session keeps it apart from what it delivered (the record’s named, beside its names), so it isn’t sent or asked for
// again, and a verdict given with it records not-received.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { room, sized } from './review-pictures-room.mjs';

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');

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
  test(`#2581 a picture only named (why: ${why}) isn’t received: the verdict records not-received`, async () => {
    const { entry, record, left } = await approvedWith({ 'chart.png': png(40, 30), [name]: bytes });
    assert.deepEqual(
      left.map((/** @type {any} */ l) => [l.name, l.why]),
      [[name, why]],
      'the turn named it, with why',
    );
    assert.equal(entry.verdict, 'approve', 'the verdict stands');
    assert.equal(entry.pictures, 'not-received');
    assert.deepEqual(record.names, ['chart.png'], 'names: what was delivered');
    assert.deepEqual(record.named, [{ name, why }], 'named: what was only named, with why');
  });
}

test('#2581 a picture a read only named isn’t received either: its verdict in that turn records not-received', async () => {
  // gamma shows it; alpha isn’t asked, so only its read gives anything. The review recorded no size for the PNG.
  const f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG }, undefined, { author: 'gamma' });
  const it = f.item();
  arrange.setItem(f.rt, f.t.id, it.id, { files: it.files.map((/** @type {any} */ x) => ({ ...x, width: undefined, height: undefined })) });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const read = await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
    assert.match(read.result.content[0].text, /plan\.svg/);
    const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Approved.');
  });
  const entry = (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'alpha').at(-1);
  assert.equal(entry.pictures, 'not-received');
});

test('#2581 in a later turn, a picture named before still isn’t received, and isn’t sent or named again', async () => {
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
  assert.equal(entry.pictures, 'not-received');
});
