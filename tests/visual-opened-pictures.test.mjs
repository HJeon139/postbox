// The show-don’t-tell checks and the pictures an agent opened, which go on its reply at the turn’s end
// (server/opened-pictures.mjs): one the room already has isn’t asked for again.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makes, opens, replyOf } from './opened-pictures-room.mjs';
import { png } from './png.mjs';

/** What the checks sent alpha back for, by code, after a reply with these words. @param {string} text @param {{ told?: boolean }} [o] */
async function sentBack(text, o) {
  const { f, names } = await replyOf(async (room, ctx, file) => {
    makes(ctx, 'page.png');
    await opens(room, ctx, file('page.png', png(40, 30)), png(40, 30), { kept: o?.told !== false });
    ctx.text(text);
  }, o);
  await f.idle();
  const lint = f.turnsOf('alpha').find((/** @type {any} */ t) => t.message.kind === 'lint');
  return { names, codes: (lint?.message.problems ?? []).map((/** @type {any} */ p) => p.code) };
}

test('a screenshot the reply names and carries isn’t asked for again, and one it only names is', async () => {
  const text = 'I checked the screenshot, `page.png`: nothing overlaps.';
  assert.deepEqual(await sentBack(text), { names: ['page.png'], codes: [] });
  assert.deepEqual(await sentBack(text, { told: false }), { names: [], codes: ['named-not-shown'] });
});

test('a look described beside the picture on the reply is sent back to cut the words, not to show it', async () => {
  const text = 'The header is now dark green across the top. Its title is white, on the left. The button is amber with rounded corners.';
  assert.deepEqual(await sentBack(text), { names: ['page.png'], codes: ['described-beside-picture'] });
});
