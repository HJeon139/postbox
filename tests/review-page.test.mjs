// The page’s own copy of a review (#2217, app/js/review-whole.mjs), through random rooms: events in order, events missed,
// a state loaded again, another history, and pages of it that arrive late. Whatever it has is what the server had then.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { servedReview } from '../server/review-route.mjs';
import { setup } from './review-rereview-fixture.mjs';
import { random } from './review-true-lines.mjs';
import { tempDir } from './temp-dirs.mjs';

/** The page’s module over a client and a DOM of its own, and what it asks the server for. */
async function page() {
  const dir = tempDir('pb-review-page-');
  const shared = pathToFileURL(join(import.meta.dirname, '../shared/')).href;
  for (const name of ['review-whole.mjs', 'review-asks.mjs'])
    writeFileSync(join(dir, name), readFileSync(new URL(`../app/js/${name}`, import.meta.url), 'utf8').replaceAll("'/shared/", `'${shared}`));
  writeFileSync(join(dir, 'dom.mjs'), "export const h = (tag, ...rest) => ({ tag, rest });\nexport const plural = (n, one) => n + ' ' + one + 's';\n");
  writeFileSync(
    join(dir, 'client.mjs'),
    `const listeners = new Set();
export const client = { epoch: 'one', on: (fn) => listeners.add(fn), emit: (change) => { for (const fn of listeners) fn(change); } };\n`,
  );
  const at = (/** @type {string} */ name) => import(pathToFileURL(join(dir, name)).href);
  return { ...(await at('review-whole.mjs')), ...(await at('review-asks.mjs')), client: (await at('client.mjs')).client };
}
const mod = await page();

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

/** What a thread is, as far as the page must have it. @param {any} t */
const shown = ({ id, status, line, outdated, comments }) => {
  const open = status === 'open' || status === 'addressed';
  return { id, status, said: comments.length, ...(open ? { line, outdated } : {}) };
};

const tally = { moved: 0, inPart: 0, late: 0 };
const turns = async () => {
  for (let i = 0; i < 3; i++) await new Promise((ok) => setImmediate(ok));
};

/** One page with the review open, which hears what the test lets it. */
class Tab {
  /** @param {any} s  the room @param {(n: number) => number} r */
  constructor(s, r) {
    Object.assign(this, { s, r, id: s.item().id, missed: false, unbroken: false });
    /** The events it hasn’t heard, each with how the review stood after it. @type {{ data: any, stood: any }[]} */
    this.sent = [];
    s.rt.store.subscribe((/** @type {any} */ e) => {
      if (['item.patch', 'item.move'].includes(e.type) && e.data.id === this.id) this.sent.push(structuredClone({ data: e.data, stood: s.item() }));
    });
    /** Whole reviews on their way, each as it was when it was asked for. @type {(() => void)[]} */
    this.arriving = [];
    globalThis.fetch = /** @type {any} */ (
      async (/** @type {string} */ url) => {
        const got = structuredClone(await servedReview(s.rt, s.t.id, this.id, new URL(url, 'http://p').searchParams));
        got.epoch = mod.client.epoch;
        await new Promise((ok) => this.arriving.push(() => ok(undefined)));
        return { ok: true, json: async () => got };
      }
    );
    this.load();
  }
  /** The state, loaded: every item is a new one. */
  load() {
    Object.assign(this, { missed: false, unbroken: false });
    this.sent.length = 0;
    this.item = structuredClone(this.s.rt.store.items(this.s.t.id).find((/** @type {any} */ i) => i.id === this.id));
    this.now = structuredClone(this.s.item());
    this.view = mod.whole(this.item);
  }
  /** Hears what was sent, in order, until the stream breaks: the rest comes as the state. @param {string} when */
  hear(when) {
    for (const { data, stood } of this.sent.splice(0)) {
      this.missed ||= this.r(12) === 0;
      if (this.missed) this.unbroken = false;
      if (this.missed) continue;
      Object.assign(this.item, structuredClone(data.patch));
      this.now = stood;
      mod.client.emit({ type: 'item.patch', data });
      if (this.r(3)) this.holds(when);
    }
  }
  /** What it has is what the server had at the last event it heard. @param {string} when */
  holds(when) {
    const has = new Map(this.view.block.threads?.map((/** @type {any} */ t) => [t.id, t]));
    const is = new Map((this.now.block.threads ?? []).map((/** @type {any} */ t) => [t.id, t]));
    for (const [id, t] of has) {
      assert.ok(is.has(id), `${when}: ${id} isn’t on the server`);
      assert.deepEqual(shown(t), shown(is.get(id)), `${when}: ${id}`);
      for (const [i, c] of t.comments.entries()) if (!c.missing) assert.equal(c.text, is.get(id).comments[i].text, `${when}: ${id}, comment ${i}`);
    }
    const { first = [] } = this.item.review ?? {};
    assert.ok(
      first.every((/** @type {any} */ t) => has.has(t.id)),
      `${when}: its first page is there`,
    );
    if (!this.item.review) assert.deepEqual([...has.keys()], [...is.keys()], `${when}: all of it, in order`);
    // Its draft whole: every open thread is here. Those that finished on older revisions are asked for as they’re opened.
    else if (!mod.isMissing(this.view))
      for (const [id, t] of is) if (['open', 'addressed'].includes(t.status)) assert.ok(has.has(id), `${when}: ${id}, open, is here`);
  }
}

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
