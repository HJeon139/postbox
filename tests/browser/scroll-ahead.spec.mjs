// Scrolling up a long room (#2101). Each range loaded above what the page holds landed as a rebuild of the transcript,
// which drew every mounted item again in one task. Here the range’s request is held behind a latch, never a timer:
// what’s on the page must stay the same nodes, in the same place, when it lands.

import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

// Tracing is off: its snapshot of the page at each action lays out what the browser skips, in a room this long.
test.use({ trace: 'off' });

const COUNT = 3000;
/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('scroll-ahead');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** A room of COUNT items, open at its end, with keys and the wheel going to the page. */
async function open(page, title) {
  const projectId = /** @type {any} */ (Object.values(app.store.state.projects)[0]).id;
  const t = app.rt.createThread({ projectId, title, personaIds: [] });
  seedBigRoom(app.store, t.id, { count: COUNT });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const last = app.store.items(t.id).at(-1).id;
  await page.waitForFunction((k) => !!document.querySelector(`#main > [data-key="${k}"]`), last, { polling: 'raf' });
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  await page.mouse.move(640, 400);
  return t;
}

/** Holds each load of the range above until let go, and says how many were asked for. */
async function heldAbove(page) {
  const waiting = [];
  let seen = 0;
  await page.route('**/api/threads/*/items?before=*', async (route) => {
    seen++;
    await new Promise((go) => waiting.push(go));
    await route.continue();
  });
  return {
    seen: () => seen,
    letGo: () => {
      for (const go of waiting.splice(0)) go(undefined);
    },
  };
}

/** How many items the page holds of the open room. */
const loadedCount = (page, t) => page.evaluate(async (id) => (await import('/app/js/client.mjs')).client.state.items[id].length, t.id);

test('#2101 a range that lands above leaves what’s on the page as it is: the same nodes, where they were', async ({ page }) => {
  const t = await open(page, 'Lands in place');
  const above = await heldAbove(page);
  for (let i = 0; i < 400 && !above.seen(); i++) {
    await page.mouse.wheel(0, -300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  expect(above.seen()).toBe(1);
  // The view at rest, then the item across its middle: its node and where it sits.
  await page.waitForFunction(
    () => {
      const w = /** @type {any} */ (window);
      const was = w.restY;
      w.restY = scrollY;
      return was === scrollY;
    },
    null,
    { polling: 'raf' },
  );
  const before = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.midNode = [...document.querySelectorAll('#main > .item')].find((n) => {
      const b = n.getBoundingClientRect();
      return b.top <= innerHeight / 2 && b.bottom >= innerHeight / 2;
    });
    w.mounted = new Set(document.querySelectorAll('#main > .item'));
    return { top: w.midNode.getBoundingClientRect().top, key: w.midNode.dataset.key };
  });
  const had = await loadedCount(page, t);
  above.letGo();
  await expect.poll(() => loadedCount(page, t), { message: 'the range above is placed' }).toBeGreaterThan(had);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const after = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    const now = new Set(document.querySelectorAll('#main > .item'));
    return {
      sameNode: w.midNode.isConnected,
      top: w.midNode.getBoundingClientRect().top,
      kept: [...w.mounted].filter((n) => now.has(n)).length,
      had: w.mounted.size,
    };
  });
  expect(after.sameNode, `item ${before.key} is the node it was`).toBe(true);
  // But the one that was first in the list, when it’s on the page: it now follows another, so its speaker line is drawn again.
  expect(after.kept, 'every item that was on the page is the node it was').toBeGreaterThanOrEqual(after.had - 1);
  expect(Math.abs(after.top - before.top), 'and it sits where it sat').toBeLessThan(1);
});
