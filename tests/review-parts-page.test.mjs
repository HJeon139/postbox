// The page’s long send in parts (#2217, app/js/review-parts.mjs): a send that stopped partway goes on only while the draft
// still holds some of its comments, and a send the person presses now goes with the verdict they chose now.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { tempDir } from './temp-dirs.mjs';

const dir = tempDir('pb-review-parts-page-');
const shared = pathToFileURL(join(import.meta.dirname, '../shared/')).href;
writeFileSync(
  join(dir, 'review-parts.mjs'),
  readFileSync(new URL('../app/js/review-parts.mjs', import.meta.url), 'utf8').replaceAll("'/shared/", `'${shared}`),
);
const { resumes, sendInParts, verdictOf } = await import(pathToFileURL(join(dir, 'review-parts.mjs')).href);

const note = (/** @type {number} */ i) => ({ line: 1, text: `Note ${i}.` });
/** A draft of n comments, and a send that lands a part by taking its comments out of it, or fails part `fails`, once. */
function draft(n, { fails = 0 } = {}) {
  let failing = fails;
  const d = /** @type {any} */ ({ comments: Array.from({ length: n }, (_v, i) => note(i)), verdict: 'request_changes' });
  /** @type {any[]} */
  const sent = [];
  /** @param {any} values @param {(m: string | null) => void} said @param {Set<any>} [only] */
  const one = async (values, said, only) => {
    if (values.part?.n === failing) {
      failing = 0;
      return said('The connection dropped.');
    }
    sent.push(values);
    d.comments = d.comments.filter((/** @type {any} */ c) => !only?.has(c));
  };
  return { d, sent, one, values: () => ({ verdict: d.verdict, comments: d.comments.map((/** @type {any} */ c) => ({ ...c })), settles: [] }) };
}

test('9.7 after a part failed, the verdict chosen now goes with the rest, not the one the send began with', async () => {
  const { d, sent, one, values } = draft(450, { fails: 2 });
  await sendInParts(d, values(), one, () => {}, 1);
  d.verdict = 'approve';
  const again = { ...values(), verdict: verdictOf(d, false) };
  await sendInParts(
    d,
    again,
    async (/** @type {any} */ v, /** @type {any} */ s, /** @type {any} */ o) => one(v, s, o),
    () => {},
    1,
  );
  assert.equal(sent.at(-1).verdict, 'approve');
  assert.equal(new Set(sent.map((v) => v.part.send)).size, 1, 'the same send, gone on');
});

test('9.7 a send all of whose parts landed takes no part in the next send, though the page died before it knew', async () => {
  const { d, sent, one, values } = draft(450);
  await sendInParts(d, values(), one, () => {}, 1);
  // As a page that died after the last part landed keeps it: the send under way, and none of its comments.
  d.unfinished = { ...sent[0].part, verdict: 'request_changes', revision: 1 };
  delete d.unfinished.n;
  d.resume = true;
  assert.equal(resumes(d, 1), false);
  d.comments = [note(999)];
  d.verdict = 'comment';
  const before = sent.length;
  await sendInParts(d, { ...values(), verdict: verdictOf(d, false) }, one, () => {}, 1);
  assert.equal(sent.length, before + 1);
  assert.deepEqual([sent.at(-1).part, sent.at(-1).verdict], [undefined, 'comment']);
});
