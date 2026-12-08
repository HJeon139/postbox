// A list's positions kept sorted and without repeats, for the indexes beside item lists (shared/item-index.mjs's turn
// index, shared/reacted-items.mjs).

/** Puts p in sorted positions, once: at the end in O(1), or by a binary search. @param {number[]} at @param {number} p */
export function placeSorted(at, p) {
  if (!at.length || at[at.length - 1] < p) return void at.push(p);
  let lo = 0;
  let hi = at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at[mid] < p) lo = mid + 1;
    else hi = mid;
  }
  if (at[lo] !== p) at.splice(lo, 0, p);
}
