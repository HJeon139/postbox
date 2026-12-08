// An incremental BM25 index over a conversation’s items (#866, W4): shared/bm25.mjs’s tokens and scores over the items
// with words, but one item’s text can be put or dropped without rebuilding the rest. An item with no words (a tool row,
// a stub, a reply still streaming) isn’t counted in N or the average length, where bm25.mjs’s buildIndex counts every
// doc it’s given. put and drop are
// O(that item’s tokens); search scores only the items named by a query term’s posting list.

import { tokenize } from './bm25.mjs';

/** @typedef {{ word: string, first: string | undefined, count: number, many?: Map<string, number> }} Posting */
/** @typedef {{ len: number, words: Posting[], order: number, source?: any }} Entry */

/** The most distinct words of a query that a search scores. */
export const MOST_TERMS = 32;

/** @param {Posting} posting */
function* matchingIdsFrom({ first, many }) {
  if (many) yield* many.keys();
  else if (first !== undefined) yield first;
}

/** @param {Posting[]} postings */
function matchingIds(postings) {
  if (postings.length === 1) return matchingIdsFrom(postings[0]);
  const ids = new Set();
  for (const posting of postings) for (const id of matchingIdsFrom(posting)) ids.add(id);
  return ids;
}

/** @param {Posting} posting @param {string} id @param {number} count */
function addPosting(posting, id, count) {
  const { first } = posting;
  if (first !== undefined) {
    // Promote once. Picking a replacement inline entry on every removal scans old map slots.
    posting.many = new Map([[first, posting.count]]);
    posting.first = undefined;
  }
  posting.many?.set(id, count);
}

export class SearchIndex {
  constructor() {
    /** @type {Map<string, Entry>} */
    this.entries = new Map();
    /** @type {Map<string, Posting>} */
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
    const words = new Array(tf.size);
    let position = 0;
    for (const [word, count] of tf) {
      let posting = this.postings.get(word);
      // Most rare words need only one inline posting. Repeated occurrences share one frequency per document.
      if (!posting) this.postings.set(word, (posting = { word, first: id, count }));
      else addPosting(posting, id, count);
      words[position++] = posting;
    }
    this.entries.set(id, { len: toks.length, words, order: this.writes, source });
    this.totalLen += toks.length;
    this.writes++;
  }
  /** @param {string} id */
  drop(id) {
    const e = this.entries.get(id);
    if (!e) return;
    for (const posting of e.words) {
      if (posting.many) {
        posting.many.delete(id);
        if (posting.many.size) continue;
      }
      this.postings.delete(posting.word);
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
    const postings = q.flatMap((word) => {
      const posting = this.postings.get(word);
      return posting ? [posting] : [];
    });
    const termsToScore = postings.map((posting) => {
      const n = posting.many?.size ?? 1;
      return { posting, idf: Math.log(1 + (N - n + 0.5) / (n + 0.5)) };
    });
    const hits = [];
    for (const id of matchingIds(postings)) {
      const e = /** @type {Entry} */ (this.entries.get(id));
      let score = 0;
      const terms = [];
      for (const { posting, idf } of termsToScore) {
        const f = id === posting.first ? posting.count : posting.many?.get(id);
        if (!f) continue;
        terms.push(posting.word);
        score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * e.len) / avgdl)));
      }
      if (score > 0) hits.push({ id, score, terms, order: e.order });
    }
    return hits
      .sort((x, y) => y.score - x.score || x.order - y.order)
      .slice(0, k)
      .map(({ id, score, terms }) => ({ id, score, terms }));
  }
}
