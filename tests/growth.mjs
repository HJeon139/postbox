// How a piece of work grows with its input, for a test that guards against quadratic or backtracking work (#2607).
// A limit in ms fails on a loaded machine, which can slow linear work as much as it likes, and passes a regression on a
// fast one. A ratio holds: ten times the input takes about ten times as long when the work is linear, and about a
// hundred times when it’s quadratic. The time is this process’s CPU time, which leaves out the time the machine gives
// other processes: timed by the wall clock on a CI runner running many test files at once, quadratic work grew 32 times,
// not 100. Each size is timed at its fastest of a few tries, after a warm-up.

import assert from 'node:assert/strict';

/** How many times longer ten times the input may take: well above linear’s 10, well below quadratic’s 100. */
export const LINEAR = 30;

/** A floor for the small size’s time, in ms, so a timer’s grain on a very short run can’t make a ratio of it. */
const FLOOR_MS = 0.1;

/**
 * The fastest of `tries` runs of the work `make(size)` gives, in ms of this process’s CPU time; making it isn’t timed.
 * @param {(size: number) => () => unknown} make @param {number} size @param {number} tries
 */
async function fastest(make, size, tries) {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < tries; i++) {
    const work = make(size);
    const started = process.cpuUsage();
    await work();
    const { user, system } = process.cpuUsage(started);
    best = Math.min(best, (user + system) / 1000);
  }
  return best;
}

/**
 * How the work grows from `n` to ten times `n`: each size’s fastest time, and their ratio.
 * @param {(size: number) => () => unknown} make  the work for an input of this size, returned to be timed
 * @param {number} n  a size whose work takes a millisecond or more, so the ratio isn’t the timer’s
 * @param {{ tries?: number }} [options]
 */
export async function growth(make, n, { tries = 3 } = {}) {
  await fastest(make, n, 1); // a warm-up, so the first size isn’t also the compiler’s
  const small = await fastest(make, n, tries + 2); // short, so more tries cost little
  const large = await fastest(make, n * 10, tries);
  return { small, large, ratio: large / Math.max(small, FLOOR_MS) };
}

/**
 * Fails when ten times the input takes LINEAR times as long or more, measured twice. A machine busy elsewhere can lift
 * one measure of linear work to 26 times, through the collector’s threads, which count as this process’s CPU time; a
 * quadratic one stays at 87 times or more on both.
 * @param {string} what  the work and its input, for the message
 * @param {(size: number) => () => unknown} make @param {number} n @param {{ tries?: number }} [options]
 */
export async function assertLinear(what, make, n, options) {
  const said = [];
  for (let i = 0; i < 2; i++) {
    const { small, large, ratio } = await growth(make, n, options);
    if (ratio < LINEAR) return;
    said.push(`${ratio.toFixed(1)} times (${small.toFixed(2)} ms, then ${large.toFixed(2)} ms)`);
  }
  assert.fail(`${what}: ten times the input took ${said.join(', then ')} as long`);
}
