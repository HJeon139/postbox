// #2581, round 13: a picture’s path is resolved once, at its turn’s handoff. attachmentPath reads the review’s current
// files, so a review changed between the handoff and the adapter’s call left Codex no localImage for a picture its text
// said came. Now the text and the inputs read the same path, the copy the turn holds; one with no path at the handoff
// is said not to have come, gets no input, and isn’t counted as had. A host turn notes one with no path the same way.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { codexInput } from '../server/adapters/codex-input.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import * as pictures from '../server/adapters/turn-pictures.mjs';
import { carryAttachments } from '../server/remote/attachments.mjs';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';

const CHART = png(40, 30);

/**
 * The review of this picture changed, as after an edit: no file of it has the picture’s hash now, so its typed copy has
 * no path by the review (attachmentPath). @param {any} rt @param {{ threadId: string, itemId: string }} p
 */
function changed(rt, { threadId, itemId }) {
  const it = rt.store.pending.item(threadId, itemId);
  arrange.setItem(rt, threadId, itemId, { files: it.files.map((/** @type {any} */ x) => ({ ...x, sha256: 'f'.repeat(64) })) });
}

test('#2581 Codex: a review changed after the handoff still gets the localImage its text says came', async () => {
  /** @type {any} */
  const seen = {};
  await room(
    { 'chart.png': CHART },
    { promptImages: 'paths', images: false },
    {
      before: (adapter, { rt }) =>
        adapter.queue('beta', async (/** @type {any} */ c) => {
          const given = adapter.given.at(-1);
          changed(rt, given.message.pictures.given[0]);
          seen.text = formatMessage(given.message, c.pathOf);
          seen.input = codexInput(seen.text, given.message, c.pathOf);
          c.text('Looked.');
        }),
    },
  );
  assert.match(seen.text, /come with this message: chart\.png/);
  const images = seen.input.filter((/** @type {any} */ p) => p.type === 'localImage');
  assert.equal(images.length, 1, 'the input its text promised');
  assert.deepEqual(readFileSync(images[0].path), CHART, 'at the copy its turn holds');
});

test('#2581 a picture with no path at the handoff is said not to have come, gets no localImage, and is noted missing', () => {
  const p = { kind: 'review-picture', name: 'chart.png', itemId: 'it_viz', blockId: 'viz', handle: 'alpha', revision: 1, path: '/x/chart.png' };
  const message = {
    kind: 'user',
    text: 'Review it.',
    pictures: { as: 'paths', given: [p], left: [], taken: [{ itemId: 'it_viz', revision: 1, carried: ['chart.png'], omitted: [] }] },
  };
  let now = /** @type {string | null} */ (null);
  const pathOf = /** @type {any} */ (pictures).pathsAtHandoff?.(message, () => now) ?? (() => now);
  now = '/x/chart.png'; // found again later: the handoff’s answer stands
  const text = formatMessage(message, pathOf);
  assert.doesNotMatch(text, /come with this message: chart\.png/);
  assert.match(text, /Not sent, as its file went as this message was made: chart\.png/);
  assert.equal(codexInput(text, message, pathOf).filter((/** @type {any} */ x) => x.type === 'localImage').length, 0);
});

test('#2581 a host turn carries no picture with no path, and notes it as missing', async () => {
  const f = await room(undefined, { promptImages: 'paths', images: false });
  const pics = structuredClone(f.asked().message.pictures);
  const out = await carryAttachments({ kind: 'user', text: 'Look', pictures: pics }, () => null);
  assert.deepEqual(out, []);
  assert.deepEqual(
    (pics.missing ?? []).map((/** @type {any} */ m) => m.name),
    ['chart.png'],
  );
});
