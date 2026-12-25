// #2581, round 13: a reviewer given a review’s pictures only as files to open (Kiro and Antigravity, whose turns name
// the files, and a read that gives paths) records files-given, not received: Postbox can’t see it open them. One whose
// turn carried them as images (Claude Code’s parts, Codex’s localImage) records received, as before.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { reviewersOf } from '../shared/review-states.mjs';
import { room } from './review-pictures-room.mjs';

/** A room on a backend with these capabilities whose first turn of beta’s approves. @param {any} capabilities */
const approvedOn = (capabilities) =>
  room(undefined, capabilities, {
    before: (adapter, { rt, sb }) =>
      adapter.queue('beta', async (/** @type {any} */ c) => {
        const { handleMcp } = await import('../server/mcp.mjs');
        const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_block', arguments: { blockId: 'viz', verdict: 'approve' } } };
        const out = await handleMcp(rt, sb.id, call, new URL(c.mcpUrl).searchParams.get('turn'));
        assert.equal(out.result.isError, false, out.result.content[0].text);
        c.text('Approved.');
      }),
  });

const entryOf = (/** @type {any} */ f, handle = 'beta') => (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === handle).at(-1);
const authorReads = (/** @type {any} */ f) =>
  formatMessage(
    f.rt.delivery
      .inbox(f.sa.id)
      .filter((/** @type {any} */ x) => x.source === 'review')
      .at(-1).message,
  );

test('#2581 a reviewer whose turn gave it the pictures as files to open records files-given, and its author hears so', async () => {
  const f = await approvedOn({ promptImages: 'files', images: false });
  assert.match(formatMessage(f.asked().message, f.asked().ctx.pathOf), /open each with your file tool before you judge it/);
  assert.equal(entryOf(f).pictures, 'files-given');
  assert.equal(reviewersOf(f.item()).find((/** @type {any} */ r) => r.handle === 'beta')?.pictures, 'files-given');
  assert.match(authorReads(f), /@beta approved having been given the pictures of revision 1 as files to open, which Postbox can’t see it open\./);
  const rec = f.rt.store.pending.session(f.sb.id).reviewPictures?.[f.item().id];
  assert.deepEqual([rec.names, rec.filed], [[], ['chart.png']], 'kept apart from what it received as images');
});

test('#2581 a reviewer whose turn carried the pictures as images, Codex’s localImage, records received', async () => {
  const f = await approvedOn({ promptImages: 'paths', images: false });
  assert.equal(entryOf(f).pictures, 'received');
});

test('#2581 a verdict after a read that gave the pictures only by path records files-given', async () => {
  // gamma shows it; alpha isn’t asked, so only its read, which gives paths on this backend, gives anything.
  const f = await room(undefined, { promptImages: 'paths', images: false }, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const read = await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
    assert.match(read.result.content[0].text, /to open with your file tool before you judge them:\n- chart\.png: \//);
    const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Approved.');
  });
  assert.equal(entryOf(f, 'alpha').pictures, 'files-given');
});
