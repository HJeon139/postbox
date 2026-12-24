// read_message on a review returns its pictures (#2581): as image parts to a backend that sees a tool’s images, as
// paths to the others, and only the ones its reader hasn’t had at this revision. Most read as alpha, which isn’t asked
// to review gamma’s review, so no turn of its own carries them first.

import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { imageParts, room, sized } from './review-pictures-room.mjs';

test('read_message on a review returns its picture as an image part to a backend that sees images', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  const out = await f.during('alpha', (c) => f.mcp(c, f.sa, 'read_message', { id: 'viz' }));
  assert.equal(imageParts(out).length, 1);
  assert.equal(imageParts(out)[0].mimeType, 'image/png');
  assert.match(out.result.content[0].text, /The pictures of revision 1 follow/);
});

test('read_message gives the others each picture’s path to open', async () => {
  const f = await room(undefined, { promptImages: 'paths' }, { author: 'gamma' });
  const out = await f.during('alpha', (c) => f.mcp(c, f.sa, 'read_message', { id: 'viz' }));
  assert.equal(imageParts(out).length, 0);
  assert.match(out.result.content[0].text, /to open with your file tool before you judge them:\n- chart\.png: \/.+\.png/);
});

test('read_message returns only the pictures the reader hasn’t had, and names the ones it has', async () => {
  const f = await room({ 'a.png': sized(900_000, 1), 'b.png': sized(900_000, 2), 'c.png': sized(900_000, 3), 'd.png': sized(900_000, 4) });
  const { given, left } = f.asked().message.pictures;
  // Read between turns: a next turn of beta’s carries the ones left out itself (review-pictures-delivery.test.mjs).
  const out = await f.rt.toolsFor(f.sb.id).read_message({ id: 'viz' });
  assert.deepEqual(
    (out.images ?? []).map((/** @type {any} */ i) => i.name),
    left.map((/** @type {any} */ p) => p.name),
    'those its turn didn’t carry, in order, and none it carried',
  );
  const had = given.map((/** @type {any} */ p) => p.name).join(', ');
  assert.ok(
    out.message.includes(
      `Postbox gave you these pictures of revision 1 already, or named them with why they can’t come, so this read doesn’t give them again: ${had}.`,
    ),
    out.message,
  );
});

test('read_message returns the pictures of a review with a comment on it, at its new revision', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  const asked = await f.during('beta', (c) =>
    f.mcp(c, f.sb, 'review_block', { blockId: 'viz', verdict: 'request_changes', comments: [{ line: 1, text: 'Label the axis.' }] }),
  );
  assert.equal(asked.result.isError, false, asked.result.content[0].text);
  assert.ok(f.item().review, 'the comment gave the review a journal, which read_message reads from');
  const updated = await f.during('gamma', (c) => f.mcp(c, f.sg, 'update_block', { block: f.block('![chart.png](figs/chart.png) labeled') }));
  assert.equal(updated.result.isError, false, updated.result.content[0].text);
  assert.equal(f.item().revision, 2);
  const out = await f.during('alpha', (c) => f.mcp(c, f.sa, 'read_message', { id: 'viz' }));
  assert.equal(imageParts(out).length, 1);
  assert.match(out.result.content[0].text, /The pictures of revision 2 follow, each after its name: chart\.png\./);
});

test('read_message that can give no picture says so, and why each was left out', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');
  const f = await room({ 'chart.png': png(40, 30), 'plan.svg': svg }, undefined, { author: 'gamma' });
  // The PNG’s file goes missing, as one removed with its review meanwhile would.
  const folder = join(f.root, 'data', 'reviews', f.t.id, `${f.item().id}.files`);
  const chart = f.item().files.find((x) => x.name === 'chart.png');
  await rm(join(folder, chart.copy));
  await rm(join(f.root, 'data', 'reviews', f.t.id, `${f.item().id}.typed`), { recursive: true, force: true });
  const out = await f.during('alpha', (c) => f.mcp(c, f.sa, 'read_message', { id: 'viz' }));
  const text = out.result.content[0].text;
  assert.equal(imageParts(out).length, 0);
  assert.match(text, /None of the pictures of revision 1 came with this read\./);
  // A file gone is tried again (#2581 round 13): the next read or turn may find it.
  assert.match(text, /Couldn’t be read just now: chart\.png\. read_message \{ id: "it_\w+" \} again returns it/);
  assert.match(text, /Not sent, as models take only PNG, JPEG, GIF and WebP: open each with your file tool before you judge it:\n- plan\.svg: \/.+\.svg/);
  assert.doesNotMatch(text, /follow, each after its name|past 8 pictures/);
  // A turn of beta’s, which owes the review, names them as the read did.
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  await f.during('beta');
  const asked = formatMessage(f.turnsOf('beta').at(-1).message, f.turnsOf('beta').at(-1).ctx.pathOf);
  assert.match(asked, /Couldn’t be read just now: chart\.png of it_/);
  assert.doesNotMatch(asked, /Judge each by what it shows|Not attached/);
});

test('read_message’s description says it gives a review’s pictures', () => {
  assert.match(TOOL_DEFS.find((t) => t.name === 'read_message').description, /a review’s pictures/);
});

test('a second read_message starts with the pictures the first didn’t give', async () => {
  const f = await room({ 'a.png': sized(900_000, 1), 'b.png': sized(900_000, 2), 'c.png': sized(900_000, 3), 'd.png': sized(900_000, 4) });
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  const names = (out) => out.result.content.filter((p) => p.type === 'text' && p.text.startsWith('Picture ')).map((p) => p.text.slice(8, -1));
  const [first, second] = await f.during('beta', async (c) => [
    names(await f.mcp(c, f.sb, 'read_message', { id: 'viz' })),
    names(await f.mcp(c, f.sb, 'read_message', { id: 'viz' })),
  ]);
  assert.ok(first.length >= 1 && first.length < 4, `${first.length} of 4 fit one read`);
  assert.ok(!first.includes(second[0]), `the second read starts with one the first didn’t give: ${first} then ${second}`);
});
