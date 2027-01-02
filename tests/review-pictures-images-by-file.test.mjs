// A backend that sees a tool’s images but opens only the files its turn named at its start, as Antigravity and Kiro: a review’s
// picture comes as an image in read_message’s answer, and one no answer carries is never named by a path it can’t open.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../server/adapters/agy-capabilities.mjs';
import { KIRO_CAPABILITIES } from '../server/adapters/kiro-cli.mjs';
import { png } from './png.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');

/** What alpha, which isn’t asked to review and so was given none of its files, hears of the SVG. @param {any} caps */
async function readAs(caps) {
  const f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG }, caps, { author: 'gamma' });
  const out = await f.during('alpha', (/** @type {any} */ c) => f.mcp(c, f.sa, 'read_message', { id: f.item().id }));
  const lines = out.result.content[0].text.split('\n');
  return { images: imageParts(out).length, svg: lines.filter((/** @type {string} */ l) => /plan\.svg/.test(l) && !l.startsWith('![')) };
}

for (const [name, capabilities] of /** @type {const} */ ([
  ['Antigravity', AGY_CAPABILITIES],
  ['Kiro', KIRO_CAPABILITIES],
]))
  test(`a read gives ${name} the PNG as an image, and says of the SVG what it said before it saw images`, async () => {
    const caps = { ...capabilities, remote: undefined };
    const [now, before] = [await readAs(caps), await readAs({ ...caps, images: false })];
    assert.deepEqual([now.images, before.images], [1, 0]);
    assert.equal(now.svg.length, 1);
    assert.match(now.svg[0], /plan\.svg\. Postbox has no route that gives an agent here a file of it/);
    assert.deepEqual(now.svg, before.svg);
  });
