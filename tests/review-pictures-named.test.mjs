// A review’s line in a turn names its pictures and carries none, so it says so to an agent the review doesn’t ask:
// eight live rooms where the person asked one directly, whose turn gave a bare clashes.png and no word of it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { namedOnly } from '../server/review-picture-named.mjs';
import { png } from './png.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

const NAMED = /You have only the name of/;
/** What alpha’s and beta’s last turns gave them as text, the room’s lines included. @param {any} f @param {string} handle */
const given = (f, handle) => JSON.stringify(f.adapter.given.filter((/** @type {any} */ g) => g.handle === handle).at(-1)?.message);

test('a turn that gives an agent a review it isn’t asked for says its picture is only named, and the read it names gives it', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  const out = await f.during('alpha', (/** @type {any} */ c) => f.mcp(c, f.sa, 'read_message', { id: f.item().id }));
  const text = given(f, 'alpha');
  assert.match(text, /You have only the name of chart\.png here/);
  assert.ok(text.includes(`read_message { id: \\"${f.item().id}\\" } gives it to you`), text);
  assert.equal(imageParts(out).length, 1);
  assert.doesNotMatch(out.result.content[0].text, NAMED, 'the read that gives it doesn’t say so');
});

test('it says it of several, and never of a review with no picture', async () => {
  const two = await room({ 'a.png': png(40, 30), 'b.png': png(40, 30, 0, 0x40) }, undefined, { author: 'gamma' });
  await two.during('alpha');
  assert.match(given(two, 'alpha'), /You have only the name of this review’s 2 pictures here/);
  const bare = { ...two.item(), files: [{ name: 'clip.mp4', type: 'video/mp4' }] };
  assert.equal(namedOnly(two.rt.store, bare, two.sa), '');
});

test('neither the reviewer whose turn carries the picture nor the review’s author hears it', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  await f.idle();
  for (const g of f.adapter.given.filter((/** @type {any} */ x) => x.handle !== 'alpha')) assert.doesNotMatch(JSON.stringify(g.message), NAMED);
  assert.ok(f.adapter.given.some((/** @type {any} */ g) => g.handle === 'beta' && g.message.pictures?.given?.length));
});
