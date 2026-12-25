// A list's positions kept sorted and without repeats, for the indexes beside item lists (shared/item-index.mjs's turn
// index, shared/marked-items.mjs).

/** Where p is, or would go, in sorted positions: the first index whose position isn't below p. @param {readonly number[]} at @param {number} p */
export function seek(at, p) {
  let lo = 0;
  let hi = at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at[mid] < p) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Puts p in sorted positions, once: at the end in O(1), or by a binary search. @param {number[]} at @param {number} p */
export function placeSorted(at, p) {
  if (!at.length || at[at.length - 1] < p) return void at.push(p);
  const lo = seek(at, p);
  if (at[lo] !== p) at.splice(lo, 0, p);
}

/** Takes p out of sorted positions, if it's there. @param {number[]} at @param {number} p */
export function dropSorted(at, p) {
  const lo = seek(at, p);
  if (at[lo] === p) at.splice(lo, 1);
}
