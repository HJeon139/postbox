// The performance budget and its verdict (#1166): what tests/browser/perf-budget.spec.mjs measures against. Pure, so a
// test feeds it numbers.
//
// How a CI run relates to the reference machine (decided 10 November 2026): CI gates only what doesn’t depend on the
// machine, the mounted elements, and reports every timing without failing on it. The 100 ms p95 is gated in a recorded
// step on the reference Mac, which turns `timings` on.

import { PAGE_ELEMENTS } from '../../app/js/window-cost.mjs';
import { percentile } from '../key-frame-stats.mjs';

/** The most any interaction’s p95 may be, from input to the next paint. */
export const P95_MS = 100;
/** The most elements the whole page may hold, the window’s own budget. */
export { PAGE_ELEMENTS };

/** A list of times as its report line. @param {number[]} ms */
export function timingOf(ms) {
  const at = (p) => {
    const v = percentile(ms, p);
    return v === null ? null : Math.round(v);
  };
  return { n: ms.length, p50: at(50), p95: at(95), max: at(100) };
}

/**
 * What in one size’s results misses the budget, one sentence each, none when it passes. A measure with no reading fails
 * too, so a probe that saw nothing can’t read as fast. timings: whether this run gates the 100 ms p95.
 * @param {{ items: number, elements: number, timings: Record<string, ReturnType<typeof timingOf>> }} result
 * @param {{ timings: boolean }} gate
 */
export function misses(result, gate) {
  const room = `${result.items.toLocaleString('en-US')} items`;
  const out = [];
  if (!(result.elements > 0)) out.push(`${room}: no elements were counted.`);
  if (result.elements > PAGE_ELEMENTS)
    out.push(`${room}: ${result.elements.toLocaleString('en-US')} elements mounted, over the budget of ${PAGE_ELEMENTS.toLocaleString('en-US')}.`);
  for (const [name, t] of Object.entries(result.timings)) {
    if (t.p95 === null) out.push(`${room}: ${name} has no reading.`);
    else if (gate.timings && t.p95 > P95_MS) out.push(`${room}: ${name} p95 is ${t.p95} ms, over ${P95_MS} ms.`);
  }
  return out;
}
