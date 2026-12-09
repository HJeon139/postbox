// Incremental BM25 search over a conversation’s items (#866, W4). Entries without searchable words
// do not contribute to document count or average length. Tool rows, move stubs and replies that are still
// streaming have no searchable words. Search reads only the query words’ postings.

import { tokenize } from './bm25.mjs';
import { addTerm, dropTerm, frequency, occurrences } from './search-postings.mjs';

/** @typedef {{ len: number, text: string, position: number, order: number, source?: any }} Entry */
/** @typedef {import('./search-postings.mjs').Posting} Posting */
/** @typedef {{ id: string, score: number, terms: string[], order: number, norm: number }} Hit */
/** Maximum distinct words scored per query. A common word can match the whole index. */
export const MOST_TERMS = 32;

export class SearchIndex {
  constructor() {
    /** @type {Map<string, Entry>} */
    this.entries = new Map();
    /** @type {Map<string, Posting>} */
    this.postings = new Map();
    /** @type {Map<number, string>} */
    this.ids = new Map();
    this.totalLen = 0;
    // Successful puts of text with words, including unchanged text. This orders score ties and assigns new positions.
    this.writes = 0;
  }

  /** An item’s text, replacing what it had. @param {string} id @param {string} text @param {any} [source] */
  put(id, text, source) {
    const previous = this.entries.get(id);
    if (previous?.text === text) {
      // An unchanged text still moves to the end of main’s tie order when the item is put again.
      previous.order = ++this.writes;
      previous.source = source;
      return;
    }
    if (previous) this.drop(id);
    const tokens = tokenize(text);
    if (!tokens.length) return;
    const order = ++this.writes;
    for (const word of tokens) addTerm(this.postings, word, order);
    this.entries.set(id, { len: tokens.length, position: order, order, text, source });
    this.ids.set(order, id);
    this.totalLen += tokens.length;
  }

  /** @param {string} id */
  drop(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    for (const word of new Set(tokenize(entry.text))) dropTerm(this.postings, word, entry.position);
    this.ids.delete(entry.position);
    this.totalLen -= entry.len;
    this.entries.delete(id);
  }

  /**
   * The best matches with the scores from shared/bm25.mjs.
   * @param {string} query @param {{ k?: number, k1?: number, b?: number }} [o]
   * @returns {{ id: string, score: number, terms: string[] }[]}
   */
  search(query, { k = 20, k1 = 1.2, b = 0.75 } = {}) {
    // Thousands of query words could otherwise hold the event loop even when reading only their matches.
    const q = [...new Set(tokenize(query))].slice(0, MOST_TERMS);
    const N = this.entries.size;
    if (!q.length || !N) return [];
    const avgdl = this.totalLen / N;
    /** @type {Map<number, Hit>} */
    const hits = new Map();
    for (const word of q) {
      const posting = this.postings.get(word);
      if (posting === undefined) continue;
      const n = frequency(posting);
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      for (const [position, f] of occurrences(posting)) {
        let hit = hits.get(position);
        if (!hit) {
          const id = /** @type {string} */ (this.ids.get(position));
          const { len, order } = /** @type {Entry} */ (this.entries.get(id));
          hit = { id, score: 0, terms: [], order, norm: k1 * (1 - b + (b * len) / avgdl) };
          hits.set(position, hit);
        }
        hit.terms.push(word);
        hit.score += idf * ((f * (k1 + 1)) / (f + hit.norm));
      }
    }
    return [...hits.values()]
      .filter(({ score }) => score > 0)
      .sort((x, y) => y.score - x.score || x.order - y.order)
      .slice(0, k)
      .map(({ id, score, terms }) => ({ id, score, terms }));
  }
}
