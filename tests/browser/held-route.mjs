// A route held behind a latch, for the specs of a slow or refusing server (#2102): never a timer.

/**
 * Holds each write to a route until let go, counting them (those made after that go straight through): `answer` then answers the held ones itself, and without it
 * they go on to the server.
 * @param {import('@playwright/test').Page} page @param {string} glob
 * @param {{ status: number, body: Record<string, unknown> }} [answer]
 */
export async function held(page, glob, answer) {
  const waiting = [];
  let seen = 0;
  let open = false;
  await page.route(glob, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    seen++;
    if (!open) await new Promise((go) => waiting.push(go));
    if (answer) return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) });
    return route.continue();
  });
  return {
    seen: () => seen,
    /** Lets the held ones go, and every one after them: a write that waits its turn behind a held one arrives later. */
    letGo: () => {
      open = true;
      for (const go of waiting.splice(0)) go(undefined);
    },
  };
}
