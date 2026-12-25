// #2581, round 13: an author that reads its own review gets none of its pictures back, as images or paths: it showed
// those files. The integrator’s live run had a Claude author’s read return its own PNG as an image.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { png } from './png.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

test('#2581 an author’s read of its own review gives none of its pictures, and says why', async () => {
  const f = await room({ 'chart.png': png(40, 30) });
  const out = await f.during('alpha', async (/** @type {any} */ c) => {
    const read = await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
    c.text('Read.');
    return read;
  });
  assert.equal(imageParts(out).length, 0, 'no image');
  const text = out.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');
  assert.match(text, /This is your own review, so this read gives none of the pictures of revision 1: they’re the files you showed: chart\.png\./);
  assert.doesNotMatch(text, /\.typed\//, 'nor a path to a copy');
});
