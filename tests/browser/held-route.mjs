// A route held behind a latch, for the specs of a slow or refusing server (#2102): never a timer.

/**
 * Holds each write to a route until let go, counting them: `answer` then answers the held ones itself, and without it
 * they go on to the server.
 * @param {import('@playwright/test').Page} page @param {string} glob
 * @param {{ status: number, body: Record<string, unknown> }} [answer]
 */
export async function held(page, glob, answer) {
  const waiting = [];
  let seen = 0;
  await page.route(glob, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    seen++;
    await new Promise((go) => waiting.push(go));
    if (answer) return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) });
    return route.continue();
  });
  return {
    seen: () => seen,
    letGo: () => {
      for (const go of waiting.splice(0)) go(undefined);
    },
  };
}
