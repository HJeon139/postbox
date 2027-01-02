// Codex prints a tool’s whole answer from the scripts it calls tools in, so an image in it reaches the model as cut-off
// text (capabilities.scriptsTools). On this computer its pictures come as files its view_image opens.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { CODEX_CAPABILITIES } from '../server/adapters/codex.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { REVIEW_PICTURES } from '../shared/limits.mjs';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { imageParts, room, sized } from './review-pictures-room.mjs';

test('read_message gives Codex a review’s pictures as files to open, never as images it would print as text', async () => {
  const f = await room(undefined, CODEX_CAPABILITIES, { author: 'gamma' });
  const out = await f.during('alpha', async (/** @type {any} */ c) => {
    const r = await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
    c.text('Read.');
    return r;
  });
  assert.equal(imageParts(out).length, 0);
  const path = /(\/\S+\.typed\/[0-9a-f]+\.png)/.exec(out.result.content[0].text)?.[1];
  assert.ok(path, out.result.content[0].text);
  assert.equal((await readFile(path)).subarray(1, 4).toString(), 'PNG');
  // Named, since its shell would print the file as text.
  assert.match(out.result.content[0].text, /to open with view_image before you judge them/);
});

test('read_message gives Codex an earlier message’s picture at its path, with no image', async () => {
  const f = await room(undefined, CODEX_CAPABILITIES);
  const bytes = png(44, 30);
  const { sha256 } = await f.rt.blobs.put(bytes);
  f.rt.store.emit('file', { id: 'fi_mock', name: 'mock.png', type: 'image/png', size: bytes.length, sha256, at: 1 });
  f.rt.sendMessage(f.t.id, { text: '@beta what is this?', attachments: [{ kind: 'file', fileId: 'fi_mock', name: 'mock.png', type: 'image/png' }] });
  await f.idle();
  const { id } = f.rt.store.items(f.t.id).findLast((/** @type {any} */ i) => i.kind === 'user');
  const line = arrange.describeItem(f.rt, f.rt.store.item(f.t.id, id), f.sa);
  assert.match(line, /Open the picture with view_image to see it\./);
  assert.doesNotMatch(line, /shows you the picture/);
  // Read again in a later turn, it’s still there.
  for (let read = 0; read < 2; read++) {
    const out = await f.during('alpha', async (/** @type {any} */ c) => {
      const r = await f.mcp(c, f.sa, 'read_message', { id });
      c.text('Read.');
      return r;
    });
    assert.equal(imageParts(out).length, 0);
    const path = /mock\.png at (\/[^\s\],]+)/.exec(out.result.content[0].text)?.[1];
    assert.ok(path, out.result.content[0].text);
    assert.deepEqual(await readFile(path), bytes);
    assert.match(out.result.content[0].text, /Open the picture with view_image to see it\./);
  }
});

test('a picture too large to send names view_image to Codex too, in a read and in its turn; an SVG, which its shell can read, doesn’t', async () => {
  const figures = { 'big.png': sized(REVIEW_PICTURES.bytes + 1000), 'map.svg': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>') };
  const f = await room(figures, CODEX_CAPABILITIES, { author: 'gamma' });
  const out = await f.during('alpha', async (/** @type {any} */ c) => {
    const r = await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
    c.text('Read.');
    return r;
  });
  for (const said of [out.result.content[0].text, formatMessage(f.asked().message, (/** @type {any} */ p) => p.path)]) {
    assert.match(said, /larger than 2\.5 MB[^\n]* with view_image before you judge it:\n- big\.png: \//);
    assert.match(said, /models take only PNG[^\n]* with your file tool before you judge it:\n- map\.svg: \//);
  }
});
