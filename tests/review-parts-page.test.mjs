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
    // As the server does: a part of a send it has already is taken, and nothing of it is stored again.
    const again = values.part && sent.some((v) => v.part?.send === values.part.send && v.part.n === values.part.n);
    if (!again) sent.push(values);
    // What landed leaves the draft: those of the part, or, sent whole, all of it, as submit marks them (blocks.mjs).
    d.comments = only ? d.comments.filter((/** @type {any} */ c) => !only.has(c)) : [];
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

test('9.7 a send that goes on after a failed middle part, with a comment written since, loses none of its comments', async () => {
  const { d, sent, one, values } = draft(1_000, { fails: 3 });
  await sendInParts(d, values(), one, () => {}, 1);
  d.comments.push({ line: 2, text: 'Written since.' });
  await sendInParts(d, { ...values(), verdict: verdictOf(d, false) }, one, () => {}, 1);
  const stored = sent.flatMap((v) => v.comments.map((/** @type {any} */ c) => c.text));
  assert.equal(d.comments.length, 0, 'the draft is sent');
  assert.equal(new Set(stored).size, 1_001, 'and every comment of it is stored, once');
  const parts = sent.filter((v) => v.part).map((v) => [v.part.n, v.part.of]);
  assert.deepEqual(parts, [
    [1, 5],
    [2, 5],
    [3, 5],
    [4, 5],
    [5, 5],
  ]);
});

test('9.7 a send that goes on with fewer comments than it had, some deleted, still ends at its last part', async () => {
  const { d, sent, one, values } = draft(1_000, { fails: 3 });
  await sendInParts(d, values(), one, () => {}, 1);
  d.comments.splice(0, 300);
  await sendInParts(d, { ...values(), verdict: verdictOf(d, false) }, one, () => {}, 1);
  assert.deepEqual(
    sent.filter((v) => v.part).map((v) => [v.part.n, v.part.of]),
    [
      [1, 5],
      [2, 5],
      [4, 5],
      [5, 5],
    ],
  );
  assert.equal(d.comments.length, 0);
});

test('9.7 more comments left than a send’s parts can hold go as a send of their own, never numbered past its last', async () => {
  const { d, sent, one, values } = draft(600, { fails: 3 });
  await sendInParts(d, values(), one, () => {}, 1);
  // As a page might have it: the send’s last part was next, with two parts’ worth of its comments left.
  d.unfinished.next = 3;
  d.comments.push(...Array.from({ length: 200 }, (_v, i) => ({ ...note(700 + i), inSend: d.unfinished.send })));
  const before = sent.length;
  await sendInParts(d, { ...values(), verdict: verdictOf(d, false) }, one, () => {}, 1);
  const after = sent.slice(before).map((v) => v.part);
  assert.ok(
    after.every((p) => p.n <= p.of && p.send !== sent[0].part.send),
    JSON.stringify(after),
  );
  assert.equal(d.comments.length, 0);
});

test('9.7 comments written since a send stopped go in its parts left, when they hold them, so it wakes its agents once', async () => {
  const { d, sent, one, values } = draft(450, { fails: 2 });
  await sendInParts(d, values(), one, () => {}, 1);
  d.comments.push({ line: 2, text: 'Written since.' });
  await sendInParts(d, { ...values(), verdict: verdictOf(d, false) }, one, () => {}, 1);
  assert.deepEqual(
    sent.map((v) => [v.part.n, v.part.of, v.comments.length]),
    [
      [1, 3, 200],
      [2, 3, 200],
      [3, 3, 51],
    ],
  );
  assert.equal(new Set(sent.map((v) => v.part.send)).size, 1, 'one send');
  assert.equal(d.comments.length, 0);
});

test('9.7 a part that landed unanswered and changed since is refused as other, and what’s left goes as a new send, none lost', async () => {
  const d = /** @type {any} */ ({ comments: Array.from({ length: 450 }, (_v, i) => note(i)), verdict: 'request_changes' });
  /** @type {Map<string, string>} */
  const stored = new Map();
  const texts = new Set();
  let lose = true;
  /** As the server does: a part kept by its send and number, the same again taken with nothing added, another refused. */
  const one = async (/** @type {any} */ v, /** @type {any} */ said, /** @type {Set<any>} */ only) => {
    const key = v.part ? `${v.part.send}/${v.part.n}` : null;
    const words = JSON.stringify(v.comments);
    if (key && stored.has(key) && stored.get(key) !== words) return said('Sent before with other comments.', undefined, 'part-other');
    if (key && !stored.has(key)) stored.set(key, words);
    for (const c of v.comments) texts.add(c.text);
    // Part 2 lands, and its answer is lost: the page can’t tell it did.
    if (v.part?.n === 2 && lose) {
      lose = false;
      return said('The connection dropped.');
    }
    d.comments = only ? d.comments.filter((/** @type {any} */ c) => !only.has(c)) : [];
  };
  const values = () => ({ verdict: d.verdict, comments: d.comments.map((/** @type {any} */ c) => ({ ...c })), settles: [] });
  const all = d.comments.map((/** @type {any} */ c) => c.text);
  await sendInParts(d, values(), one, () => {}, 1);
  d.comments.splice(0, 1);
  await sendInParts(d, { ...values(), verdict: verdictOf(d, false) }, one, () => {}, 1);
  assert.equal(d.comments.length, 0, 'it ends: the draft is sent');
  assert.equal(d.unfinished, null);
  assert.deepEqual(
    all.filter((t) => t !== 'Note 200.' && !texts.has(t)),
    [],
    'no comment is lost',
  );
});
