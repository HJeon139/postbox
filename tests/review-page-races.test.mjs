// The page’s copy of a review as its pages race what it hears (#2217, app/js/review-whole.mjs and review-asks.mjs): a page
// asked for before a gap, a thread asked for again at a later revision, and a place read before a change heard since.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mod, Tab, turns } from './review-page-fixture.mjs';
import { setup } from './review-rereview-fixture.mjs';

/** A page the tab asked for comes in, and the review is drawn again. @param {any} tab */
async function arrives(tab) {
  await turns();
  tab.arriving.shift()?.();
  await turns();
  void tab.view.block;
}
const isOpenThread = (/** @type {any} */ t) => ['open', 'addressed'].includes(t.status);

test('a draft page asked for before the page lost track doesn’t make the draft whole: it’s asked for again from its first page', async () => {
  const s = setup();
  const critic = s.rt.toolsFor(s.critic.id);
  for (let k = 0; k < 3; k++)
    await critic.review_block({ blockId: 'plan', comments: Array.from({ length: 40 }, (_v, i) => ({ line: 1, text: `P${k * 40 + i}.` })) });
  const tab = /** @type {any} */ (new Tab(s, () => 1));
  void tab.view.block;
  for (let i = 0; i < 2; i++) {
    void mod.askPage(tab.view, s.t.id, 'draft', {});
    await arrives(tab);
  }
  // A change it misses, then its last page asked for, then the state loaded again: it lost track meanwhile.
  await critic.review_block({ blockId: 'plan', comments: [{ line: 2, text: 'Missed.' }] });
  void mod.askPage(tab.view, s.t.id, 'draft', {});
  await turns();
  tab.load();
  void tab.view.block;
  await arrives(tab);
  const open = s.item().block.threads.filter(isOpenThread).length;
  const here = tab.view.block.threads.filter(isOpenThread).length;
  assert.ok(mod.isMissing(tab.view) || here === open, `${here} of ${open} open threads here, and it says the draft is whole`);
  await s.settle();
});

/**
 * A finished thread the person writes in, and the review revised over it twice: each time, the page asks where it is
 * on the text now. @param {any} s
 */
async function writtenInAcrossRevisions(s) {
  const critic = s.rt.toolsFor(s.critic.id);
  await critic.review_block({ blockId: 'plan', comments: [{ line: 4, text: 'Why cache?' }] });
  await critic.review_block({ blockId: 'plan', resolve: ['critic-1'] });
  const tab = /** @type {any} */ (new Tab(s, () => 1));
  void tab.view.block;
  mod.writesIn(tab.view, new Set(['critic-1']));
  return tab;
}

test('a thread the person writes in goes stale at a second revision too: the page asks again, and stops saying it’s loading', async () => {
  const s = setup();
  const tab = await writtenInAcrossRevisions(s);
  for (const top of ['One.', 'Two.']) {
    await s.update({ content: `${top}\n${s.item().block.content}`, threads: [] });
    tab.hear(`revised: ${top}`);
    void tab.view.block;
    mod.restNote(tab.view, { threadId: s.t.id, revision: null });
    await arrives(tab);
    assert.equal(mod.isMissing(tab.view), false, `after “${top}”, it has where the thread is`);
  }
  await s.settle();
});

test('a thread’s place that came while another change landed is asked for again, never taken as where it is', async () => {
  const s = setup();
  const tab = await writtenInAcrossRevisions(s);
  await s.update({ content: `Top.\n${s.item().block.content}`, threads: [] });
  tab.hear('revised');
  void tab.view.block;
  mod.restNote(tab.view, { threadId: s.t.id, revision: null });
  for (let i = 0; i < 50 && !tab.arriving.length; i++) await turns();
  assert.equal(tab.arriving.length, 1, 'the server has read where it is');
  // Another change lands, and is heard, before that answer.
  const meanwhile = await s.rt
    .toolsFor(s.critic.id)
    .review_block({ blockId: 'plan', revision: s.item().revision, comments: [{ line: 1, text: 'Meanwhile.' }] });
  assert.equal(meanwhile.ok, true, meanwhile.message);
  tab.hear('meanwhile');
  await arrives(tab);
  mod.restNote(tab.view, { threadId: s.t.id, revision: null });
  await arrives(tab);
  const line = (/** @type {any} */ t) => t?.line;
  assert.equal(line(tab.view.block.threads.find((/** @type {any} */ t) => t.id === 'critic-1')), 5, 'where a reply would open it on the text now');
  assert.equal(mod.isMissing(tab.view), false);
  await s.settle();
});
