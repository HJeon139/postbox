// Counts the comment highlight’s builds (#1151), for review-highlight-cost.spec.mjs and the performance budget
// (perf-budget.spec.mjs, #1166).

/** Counts each Highlight built and each one set, from before the page’s own scripts run. @param {import('@playwright/test').Page} page */
export async function countHighlights(page) {
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.pbHighlights = { built: 0, set: 0 };
    if (typeof w.Highlight !== 'function' || !w.CSS?.highlights) return;
    const Real = w.Highlight;
    w.Highlight = class extends Real {
      constructor(...ranges) {
        super(...ranges);
        w.pbHighlights.built++;
      }
    };
    const set = w.CSS.highlights.set.bind(w.CSS.highlights);
    w.CSS.highlights.set = (name, h) => {
      if (name === 'rv-quote') w.pbHighlights.set++;
      return set(name, h);
    };
  });
}

/** @param {import('@playwright/test').Page} page @returns {Promise<{ built: number, set: number }>} */
export const highlightCounts = (page) => page.evaluate(() => /** @type {any} */ (window).pbHighlights);
