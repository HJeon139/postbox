// One list of a review’s index in key order, read from its newest end (#2217, designs/architecture/review-threads.md,
// “Pages”): a page looks at the threads it gives, and no others. A thread is added at the end as its key goes up, and its
// place is taken out as it leaves the list, found by its key (a binary search, and one splice), so every place is a
// thread in the list, whatever leaves it and in what order.

/** @typedef {import('./review-index.mjs').Thread} Thread */

export class KeyOrder {
  /** Each thread with its key as it was put here, in key order. @type {[number, Thread][]} */
  #at = [];

  /** @param {Map<string, Thread>} list  the list it orders, which says what’s in it now */
  constructor(list) {
    this.list = list;
    for (const t of list.values()) this.#at.push([t.key, t]);
  }

  /** How many places a page may pass, those of threads that left the list or moved on in it too. */
  get places() {
    return this.#at.length;
  }

  /** A thread just put in the list, with the newest key. @param {Thread} thread */
  put(thread) {
    this.#at.push([thread.key, thread]);
  }

  /** A thread just left the list, with the key it had in it: its place goes, so no page passes it. @param {Thread} thread */
  left(thread) {
    const i = this.#before(thread.key);
    if (this.#at[i]?.[1] === thread) this.#at.splice(i, 1);
  }

  /**
   * Up to size threads below a key, newest first, that fit, and the key of the page after them, or null on the last.
   * @param {number} below @param {number} size @param {(t: Thread) => boolean} fits @returns {{ threads: Thread[], next: number | null }}
   */
  below(below, size, fits) {
    /** @type {Thread[]} */
    const found = [];
    for (let i = this.#before(below) - 1; i >= 0; i--) {
      const [key, t] = this.#at[i];
      if (t.key !== key || this.list.get(t.id) !== t || !fits(t)) continue;
      if (found.length === size) return { threads: found, next: /** @type {Thread} */ (found.at(-1)).key };
      found.push(t);
    }
    return { threads: found, next: null };
  }

  /** Where the first key at or past one is. @param {number} key */
  #before(key) {
    let low = 0;
    let high = this.#at.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.#at[middle][0] < key) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}
