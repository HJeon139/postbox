// This helper counts the writes a page sends as its fetch is called, so a press’s request is counted before the press
// returns, whatever the network does with it: a spec can then say a second press sent nothing (#2808).

/**
 * Counts every write the page makes from its next load on. @param {import('@playwright/test').Page} page
 */
export const countWrites = (page) =>
  page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.writes = [];
    const fetch = w.fetch;
    w.fetch = (/** @type {any} */ input, /** @type {any} */ init) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET') w.writes.push(`${method} ${new URL(String(input), location.href).pathname}`);
      return fetch(input, init);
    };
  });

/**
 * How many writes the page has sent whose method and path, as “DELETE /api/hosts/h_1”, match.
 * @param {import('@playwright/test').Page} page @param {RegExp} match
 * @returns {Promise<number>}
 */
export const writesSent = (page, match) =>
  page.evaluate((re) => /** @type {any} */ (window).writes.filter((/** @type {string} */ w) => new RegExp(re).test(w)).length, match.source);
