// What a turn or a read says returns a picture it left out (server/adapters/turn-pictures.mjs, leftLines): a read that
// would give it, never one that gives nothing, and the next turn said once.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { leftLines } from '../server/adapters/turn-pictures.mjs';
import { png } from './png.mjs';
import { room, sized } from './review-pictures-room.mjs';

test('#2731 a named read past what a read carries says which named read returns the rest, not a plain one', async () => {
  // Two pictures of 1.5 MB: one read carries 2.5 MiB, so the second is left for room.
  const f = await room({ 'a.png': sized(1_500_000), 'b.png': sized(1_500_000, 0x40), 'chart.png': png(40, 30) });
  const text = await f.during('beta', async (/** @type {any} */ c) => {
    const out = await f.mcp(c, f.sb, 'read_message', { id: 'viz', pictures: ['a.png', 'b.png'] });
    c.text('Read.');
    return out.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');
  });
  assert.match(text, /: b\.png\. read_message \{ id: "it_\w+", pictures: \["b\.png"\] \} returns them/);
});

test('#2731 a picture that couldn’t be read, for an agent whose reads can’t give it, is said to come with its next turn, once', () => {
  const batch = { as: 'files', readable: false, given: [], left: [{ name: 'a.png', itemId: 'it_1', why: 'unread' }], taken: [{ itemId: 'it_1', revision: 1 }] };
  const said = formatMessage({ kind: 'user', text: 'Go.', pictures: batch }, () => null);
  assert.match(said, /Couldn’t be read just now: a\.png of it_1\. Your next turn’s message carries it, whatever starts it; Postbox starts none for this\./);
  assert.deepEqual(leftLines([{ name: 'a.png', why: 'unread' }], { per: 'a read', of: '', again: 'read_message { id: "it_1" }' }), [
    'Couldn’t be read just now: a.png. read_message { id: "it_1" } returns it, or your next turn’s message carries it.',
  ]);
});

test('#2731 a read of an earlier revision past what a read carries names that revision’s read for the rest', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const f = await room({ 'a.png': sized(1_500_000), 'b.png': sized(1_500_000, 0x40) });
  for (const n of ['a.png', 'b.png']) await writeFile(join(f.root, 'work', 'figs', n), png(40, 30, 0, n === 'a.png' ? 1 : 2));
  await f.edit('![a.png](figs/a.png)\n![b.png](figs/b.png)\nSmaller.', ['a.png', 'b.png']);
  await f.idle();
  const text = await f.during('beta', async (/** @type {any} */ c) => {
    const out = await f.mcp(c, f.sb, 'read_message', { id: 'viz', version: 1, pictures: ['a.png', 'b.png'] });
    c.text('Read.');
    return out.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');
  });
  assert.match(text, /: b\.png\. read_message \{ id: "it_\w+", version: 1, pictures: \["b\.png"\] \} returns them/);
});
