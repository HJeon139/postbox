// What scroll-ahead.spec.mjs and scroll-ahead-held.spec.mjs share (#2101): a long room open at its end, a latch on the
// load of the range above, and the waits both use. A load is held behind the latch, never a timer.

import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import { synced } from './postbox.mjs';

export const COUNT = 3000;

/** A room of COUNT items, open at its end, with keys and the wheel going to the page. arranged: changes to it before it opens. */
export async function open(app, page, title, arranged = (/** @type {any} */ _t) => {}) {
  const projectId = /** @type {any} */ (Object.values(app.store.state.projects)[0]).id;
  const t = app.rt.createThread({ projectId, title, personaIds: [] });
  seedBigRoom(app.store, t.id, { count: COUNT });
  arranged(t);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const last = app.store.items(t.id).at(-1).id;
  await page.waitForFunction((k) => !!document.querySelector(`#main > [data-key="${k}"]`), last, { polling: 'raf' });
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  await page.mouse.move(640, 400);
  return t;
}

/**
 * Holds each load of the range above until let go, and says how many were asked for. Let go, it holds none asked for
 * after: one held for good would leave a case waiting on a load that never lands (#2101’s review).
 */
export async function heldAbove(page) {
  const waiting = [];
  let seen = 0;
  let holding = true;
  await page.route('**/api/threads/*/items?before=*', async (route) => {
    seen++;
    if (holding) await new Promise((go) => waiting.push(go));
    await route.continue();
  });
  return {
    seen: () => seen,
    letGo: () => {
      holding = false;
      for (const go of waiting.splice(0)) go(undefined);
    },
  };
}

/** How many items the page holds of the open room. */
export const loadedCount = (page, t) => page.evaluate(async (id) => (await import('/app/js/client.mjs')).client.state.items[id].length, t.id);
/** Up by the wheel, a third of a screen at a time, until the page asks for the range above. */
export async function upUntilAsked(page, above) {
  for (let i = 0; i < 400 && !above.seen(); i++) {
    await page.mouse.wheel(0, -300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
}

/** Resolves once the view has stood still for a frame. */
export const atRest = (page) =>
  page.waitForFunction(
    () => {
      const w = /** @type {any} */ (window);
      const was = w.restY;
      w.restY = scrollY;
      return was === scrollY;
    },
    null,
    { polling: 'raf' },
  );

/** How many loads of the open room are in flight. */
export const loadsOf = (page, t) => page.evaluate(async (id) => (await import('/app/js/client.mjs')).client.ranges.get(id)?.loads, t.id);
