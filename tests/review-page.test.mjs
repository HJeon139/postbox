// The page’s own copy of a review (#2217, app/js/review-whole.mjs), through random rooms: events in order, events missed,
// a state loaded again, another history, and pages of it that arrive late. Whatever it has is what the server had then.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mod, Tab, turns } from './review-page-fixture.mjs';
import { setup } from './review-rereview-fixture.mjs';
import { random } from './review-true-lines.mjs';

/** One random change of the review, by anyone. @param {any} s @param {(n: number) => number} r */
async function change(s, r) {
  const { threads = [], content } = s.item().block;
  const any = threads.length ? threads[r(threads.length)].id : null;
  const lines = content.split('\n');
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  const act = (/** @type {string} */ action, /** @type {any} */ values) => s.rt.act(s.t.id, s.item().id, action, values).catch(() => {});
  const how = r(8);
  if (how < 3 || !any) return critic({ comments: Array.from({ length: 1 + r(6) }, (_v, i) => ({ line: 1 + r(lines.length), text: `Point ${i}.` })) });
  if (how === 3) return critic({ comments: [{ threadId: any, text: 'And?' }] });
  if (how === 4) return act('submit', { verdict: 'comment', comments: [{ threadId: any, text: 'Mine.' }, ...(r(2) ? [{ line: 1, text: 'Mine too.' }] : [])] });
  if (how === 5) return act('@status', { threadId: any, status: r(2) ? 'resolved' : 'open' });
  if (how === 6) return s.update({ threads: threads.filter(() => r(4) === 0).map((/** @type {any} */ t) => ({ id: t.id, status: 'resolved' })) });
  lines.splice(r(lines.length), r(2), `A line ${r(1000)}.`);
  return s.update({ content: lines.join('\n'), threads: [] });
}

const tally = { moved: 0, inPart: 0, late: 0 };
for (let seed = 1; seed <= 25; seed++)
  test(`7.29, 7.43, 7.45 the page’s copy of a review is the server’s at every event it hears, seed ${seed}`, async () => {
    const r = random(seed);
    const s = setup();
    const tab = /** @type {any} */ (new Tab(s, r));
    for (let step = 0; step < 40; step++) {
      await change(s, r);
      // The author has read each answer, so its updates aren’t refused.
      if (s.item().answer?.read === false) s.rt.threads.patchItem(s.t.id, tab.id, { answer: { ...s.item().answer, read: true } });
      if (r(4)) tab.hear(`step ${step}`);
      if (tab.missed && r(2)) {
        if (r(3) === 0) mod.client.epoch = `history ${step}`;
        tab.load();
        tab.holds(`step ${step}, loaded again`);
      }
      if (r(4) === 0 && !tab.arriving.length && mod.isMissing(tab.view)) {
        void mod.askPage(tab.view, s.t.id, 'draft', {});
        tab.unbroken = true;
      }
      await turns();
      if (tab.arriving.length && r(3) === 0) {
        tab.arriving.shift()?.();
        await turns();
        tally.late++;
        // Heard since or still to hear, every event is there: it isn’t asked for again.
        if (tab.unbroken) {
          tab.hear(`step ${step}, once it’s in`);
          void tab.view.block; // drawn
          if (tab.unbroken) tab.holds(`step ${step}: a page in`);
        }
      }
      if (!tab.missed) tab.holds(`step ${step}, after it settled`);
      tally.moved += Number(Boolean(tab.item.review));
      tally.inPart += Number(mod.isMissing(tab.view));
    }
    await s.settle();
  });

test('those rooms had what they’re for: reviews in part, and pages that came late', () => {
  // The draft comes 50 threads a page, so fewer rooms are ever in part than when it came whole.
  assert.ok(tally.moved > 600 && tally.inPart > 50 && tally.late > 15, JSON.stringify(tally));
});

test('Postbox read its data again, and another comment took the place of one it hadn’t saved: the page doesn’t keep the old one’s words', () => {
  const comment = (/** @type {string} */ text) => ({ author: '@critic', text });
  const thread = (/** @type {string[]} */ words, /** @type {number[]} */ here) => ({
    id: 'critic-1',
    n: 0,
    status: 'open',
    line: 1,
    started: 1,
    at: { line: 1 },
    count: words.length,
    said: here.map((i) => [i, comment(words[i])]),
  });
  const review = (/** @type {any} */ t) => ({
    size: 900,
    lost: 0,
    counts: { comments: 5, open: 1, addressed: 0, resolved: 0, outdated: 0, draft: 1 },
    waits: {},
    finished: {},
    first: [t],
  });
  const item = { id: 'it_history', block: { type: 'review' }, review: review(thread(['a', 'b', 'undone', 'd', 'e'], [0, 1, 2, 3, 4])) };
  assert.equal(mod.whole(item).block.threads[0].comments[2].text, 'undone');
  mod.client.epoch = 'after Retry';
  const now = { ...item, review: review(thread(['a', 'b', 'another', 'd', 'e'], [0, 3, 4])) };
  assert.deepEqual(
    mod.whole(now).block.threads[0].comments.map((/** @type {any} */ c) => c.missing ?? c.text),
    ['a', true, true, 'd', 'e'],
  );
});

test('an old review on screen, whose comments only its answer had, moves: the page knows it doesn’t have them all', async () => {
  const s = setup();
  const comments = Array.from({ length: 30 }, (_v, i) => ({ line: 1 + (i % 5), text: `Old ${i}.` }));
  const answer = { action: 'submit', values: { verdict: 'comment', comments }, revision: 1, read: true, at: 1 };
  s.rt.threads.patchItem(s.t.id, s.item().id, { answered: true, answer });
  const tab = /** @type {any} */ (new Tab(s, () => 1));
  assert.deepEqual(tab.view.block.threads ?? [], []);
  const r = await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 1, text: 'New.' }] });
  assert.equal(r.ok, true, r.message);
  tab.hear('moved');
  assert.deepEqual([s.item().block.threads.length, tab.view.block.threads.length, mod.isMissing(tab.view)], [31, 20, true]);
  await s.settle();
});

test('the person’s own words open their thread though a page of the review arrives before the event that carries them', async () => {
  const s = setup();
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: Array.from({ length: 25 }, () => ({ line: 1, text: 'One.' })) });
  const tab = /** @type {any} */ (new Tab(s, () => 1));
  void tab.view.block;
  mod.saidSince(tab.view);
  await s.rt.act(s.t.id, tab.id, 'submit', { verdict: 'comment', comments: [{ threadId: 'critic-3', text: 'Mine.' }] });
  void mod.askPage(tab.view, s.t.id, 'draft', {});
  await turns();
  tab.arriving.shift()?.();
  await turns();
  tab.hear('late');
  void tab.view.block;
  assert.deepEqual(mod.saidSince(tab.view), ['critic-3']);
  await s.settle();
});
