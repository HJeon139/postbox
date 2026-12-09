// A small seeded generator for the tests' random streams. Each draw is taken from the high bits: the low bits of this
// linear congruential generator repeat with a short period, so `% m` of a small m came out correlated, and some
// streams never reached the cases they were written for (#2113: a mutant of noteReplaced passed item-index's stream).

/** @param {number} seed @returns {(m: number) => number} a draw in [0, m) */
export function random(seed) {
  let s = seed;
  return (m) => {
    // Math.imul keeps the product exact (a plain product passes 2^53 and loses its low bits); mod 2^31 by the mask.
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((s / 2 ** 31) * m);
  };
}
