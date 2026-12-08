// An incremental BM25 index over a conversation’s items (#866, W4): shared/bm25.mjs’s tokens and scores over the items
// with words, but one item’s text can be put or dropped without rebuilding the rest. An item with no words (a tool row,
// a stub, a reply still streaming) isn’t counted in N or the average length, where bm25.mjs’s buildIndex counts every
// doc it’s given. put and drop are
// O(that item’s tokens); search scores only the items named by a query term’s posting list.

import { tokenize } from './bm25.mjs';

/** @typedef {{ len: number, tf: Map<string, number>, order: number, source?: any }} Entry */

/** The most distinct words of a query that a search scores. */
export const MOST_TERMS = 32;

/** @param {Map<string, Set<string>>} postings @param {string[]} query */
function matchingIds(postings, query) {
  if (query.length === 1) return postings.get(query[0]) ?? [];
  const ids = new Set();
  for (const term of query) for (const id of postings.get(term) ?? []) ids.add(id);
  return ids;
}

export class SearchIndex {
  constructor() {
    /** @type {Map<string, Entry>} */
    this.entries = new Map();
    /** @type {Map<string, Set<string>>} */
    this.postings = new Map();
    this.totalLen = 0;
    /** How many entries were written, for the tests that pin incremental updates. */
    this.writes = 0;
  }
  /** An item’s text, replacing what it had; empty text drops it. @param {string} id @param {string} text @param {any} [source] */
  put(id, text, source) {
    this.drop(id);
    const toks = tokenize(text);
    if (!toks.length) return;
    /** @type {Map<string, number>} */
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) {
      let ids = this.postings.get(t);
      if (!ids) this.postings.set(t, (ids = new Set()));
      ids.add(id);
    }
    this.entries.set(id, { len: toks.length, tf, order: this.writes, source });
    this.totalLen += toks.length;
    this.writes++;
  }
  /** @param {string} id */
  drop(id) {
    const e = this.entries.get(id);
    if (!e) return;
    for (const t of e.tf.keys()) {
      const ids = /** @type {Set<string>} */ (this.postings.get(t));
      ids.delete(id);
      if (!ids.size) this.postings.delete(t);
    }
    this.totalLen -= e.len;
    this.entries.delete(id);
  }
  /**
   * The best matches, as shared/bm25.mjs’s search scores them.
   * @param {string} query @param {{ k?: number, k1?: number, b?: number }} [o]
   * @returns {{ id: string, score: number, terms: string[] }[]}
   */
  search(query, { k = 20, k1 = 1.2, b = 0.75 } = {}) {
    // At most MOST_TERMS words: each can match every entry, and a query of thousands held the server for seconds.
    const q = [...new Set(tokenize(query))].slice(0, MOST_TERMS);
    const N = this.entries.size;
    if (!q.length || !N) return [];
    const avgdl = this.totalLen / N;
    const idf = new Map(
      q.map((t) => {
        const n = this.postings.get(t)?.size ?? 0;
        return [t, Math.log(1 + (N - n + 0.5) / (n + 0.5))];
      }),
    );
    const hits = [];
    for (const id of matchingIds(this.postings, q)) {
      const e = /** @type {Entry} */ (this.entries.get(id));
      let score = 0;
      const terms = [];
      for (const t of q) {
        const f = e.tf.get(t);
        if (!f) continue;
        terms.push(t);
        score += (idf.get(t) ?? 0) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * e.len) / avgdl)));
      }
      if (score > 0) hits.push({ id, score, terms, order: e.order });
    }
    return hits
      .sort((x, y) => y.score - x.score || x.order - y.order)
      .slice(0, k)
      .map(({ id, score, terms }) => ({ id, score, terms }));
  }
}
