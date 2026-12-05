// The transcript window’s heights for a list that grows at both ends (#2101). A range loaded above the one the page
// holds puts its items ahead of every other, and Heights (window-heights.mjs) grows only at its end: its trees are
// indexed from the first item. So the items that came in ahead are kept in a second Heights, in reverse, which grows
// at its own end as they arrive. A range landing above then costs its own items, whatever the list’s length, where
// building the heights again cost every item the page holds. Pure, so node can test it.

import { Heights } from './window-heights.mjs';

/** Every item’s height, measured or estimated by kind, for a list that takes items at its start too. */
export class HeightsEnds {
  /** @param {Record<string, number>} [seeds] @param {number} [fallback] */
  constructor(seeds, fallback) {
    /** The items from the first one this list was made with, in order. */
    this.back = new Heights(seeds, fallback);
    /** The items that came in ahead of those, the nearest first: item i of the list is front’s (front.length - 1 - i). */
    this.front = new Heights(seeds, fallback);
  }
  get length() {
    return this.front.length + this.back.length;
  }
  /** One estimate a kind, whichever end its items are at: both ends count toward the same median. @param {string} k */
  share(k) {
    this.front.kind(k).median = this.back.kind(k).median;
  }
  /** @param {string} k */
  estimate(k) {
    return this.back.estimate(k);
  }
  /** Each kind’s measurements so far from another list’s heights (Heights.carry). @param {HeightsEnds} from */
  carry(from) {
    this.back.carry(from.back);
    for (const k of this.back.kinds.keys()) this.share(k);
  }
  /** Adds the next item at the end, of kind k, unmeasured. @param {string} k */
  push(k) {
    this.back.push(k);
    this.share(k);
  }
  /** Adds items ahead of every other, unmeasured: their kinds, in the list’s order. @param {string[]} kinds */
  unshift(kinds) {
    for (let j = kinds.length - 1; j >= 0; j--) {
      this.share(kinds[j]);
      this.front.push(kinds[j]);
    }
  }
  /** Which end holds item i, and its place there. @param {number} i @returns {[Heights, number]} */
  at(i) {
    const ahead = this.front.length;
    return i < ahead ? [this.front, ahead - 1 - i] : [this.back, i - ahead];
  }
  /** Item i measured at h px. @param {number} i @param {number} h */
  measure(i, h) {
    const [end, at] = this.at(i);
    end.measure(at, h);
  }
  /** Item i becomes kind k (a stub takes a moved item’s place). @param {number} i @param {string} k */
  retype(i, k) {
    this.share(k);
    const [end, at] = this.at(i);
    end.retype(at, k);
  }
  /** A width change: every measurement is stale, the estimates stay. */
  forget() {
    this.front.forget();
    this.back.forget();
  }
  /** The height of items [from, to): measured where known, estimated by kind where not. @param {number} from @param {number} to */
  span(from, to) {
    const ahead = this.front.length;
    const a = Math.min(from, ahead);
    const b = Math.min(to, ahead);
    return this.front.span(ahead - b, ahead - a) + this.back.span(Math.max(from, ahead) - ahead, Math.max(to, ahead) - ahead);
  }
  /** Updates made to the trees, for the test that an estimate moving touches no item. */
  get updates() {
    return this.front.updates + this.back.updates;
  }
}

/** @param {Record<string, number>} [seeds] @param {number} [fallback] */
export const createHeights = (seeds, fallback) => new HeightsEnds(seeds, fallback);
