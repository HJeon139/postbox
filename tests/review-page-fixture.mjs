// The page’s own copy of a review on a server of its own (#2217, app/js/review-whole.mjs and review-asks.mjs): the page’s
// modules over a client and a DOM of their own, and a tab that hears what a test lets it. Shared by the page’s tests.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { servedReview } from '../server/review-route.mjs';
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
export const mod = await page();

/** What a thread is, as far as the page must have it. @param {any} t */
export const shown = ({ id, status, line, outdated, comments }) => {
  const open = status === 'open' || status === 'addressed';
  return { id, status, said: comments.length, ...(open ? { line, outdated } : {}) };
};

export const turns = async () => {
  for (let i = 0; i < 3; i++) await new Promise((ok) => setImmediate(ok));
};

/** One page with the review open, which hears what the test lets it. */
export class Tab {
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
