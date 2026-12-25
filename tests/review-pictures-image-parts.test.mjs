// #2581, round 13, the code-quality review’s P2 7: the laptop’s server and a host’s shim give an agent a review’s
// pictures as the same MCP parts, from one mapper, and the kinds of picture that go are one list.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textResult, withImages } from '../server/remote/host/shim-harness.mjs';
import * as parts from '../shared/remote-protocol-parts.mjs';
import { png } from './png.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

test('#2581 a local read’s picture parts and a host shim’s are the same, from one mapper', async () => {
  const f = await room({ 'a.png': png(40, 30), 'b.png': png(30, 20) }, undefined, { author: 'gamma' });
  const local = await f.during('alpha', (/** @type {any} */ c) => f.mcp(c, f.sa, 'read_message', { id: 'viz' }));
  const images = imageParts(local).map((/** @type {any} */ p, /** @type {number} */ i) => ({
    name: ['a.png', 'b.png'][i],
    mimeType: p.mimeType,
    data: p.data,
  }));
  assert.equal(images.length, 2);
  const after = local.result.content.slice(1);
  assert.deepEqual(after, /** @type {any} */ (parts).namedImageParts?.(images), 'the local parts are the shared mapper’s');
  assert.deepEqual(withImages(textResult('x'), images).content.slice(1), after, 'and the shim’s are the same');
});

test('#2581 the kinds of picture that go are one list, the wire’s', () => {
  assert.deepEqual(/** @type {any} */ (parts).MODEL_IMAGE_TYPES, ['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
});
