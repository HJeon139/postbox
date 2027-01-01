// The measuring half of the performance budget (#1166), apart from its gate (tools/perf/budget.mjs and
// tests/browser/perf-budget.spec.mjs). Every probe uses only what Chromium and Firefox both have: performance.now()
// around requestAnimationFrame, and getElementsByTagName('*').

import { cpus, loadavg } from 'node:os';

/** Draws one frame, then runs after it: a message posted from a frame callback arrives once that frame is painted. */
const PAINTED = `window.__painted = () => new Promise((done) => requestAnimationFrame(() => {
  const c = new MessageChannel();
  c.port1.onmessage = () => { c.port1.close(); done(); };
  c.port2.postMessage(0);
}));`;

/** The longest the page went without running a timer, in ms, from watch() to longest(): a long task in any browser. */
const LONGEST = `window.__watch = () => {
  let last = performance.now(), worst = 0, on = true;
  const tick = () => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
    if (on) setTimeout(tick, 0);
  };
  setTimeout(tick, 0);
  window.__longest = () => { on = false; return Math.max(worst, performance.now() - last); };
};`;

/**
 * Puts the probes on every document the page opens, before its own scripts, and records when `lastKey`’s item was first
 * painted, in ms from the start of the load. Call it before page.goto.
 * @param {import('@playwright/test').Page} page  @param {string} lastKey  the newest item of the room opened
 */
export async function install(page, lastKey) {
  await page.addInitScript(`${PAINTED}${LONGEST}
    if (window === top) {
      window.__watch();
      const look = () => {
        if (document.querySelector('.transcript > [data-key="${lastKey}"]'))
          window.__painted().then(() => { window.__started = { ms: performance.now(), longest: window.__longest() }; });
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }`);
}

/**
 * Loads the room and returns the time to its newest item’s first paint, and the longest task on the way.
 * @param {import('@playwright/test').Page} page  @param {string} url  @param {number} timeout
 * @returns {Promise<{ ms: number, longest: number }>}
 */
export async function startUp(page, url, timeout) {
  await page.goto('about:blank');
  await page.goto(url, { timeout });
  await page.waitForFunction(() => !!(/** @type {any} */ (window).__started), undefined, { polling: 'raf', timeout });
  return page.evaluate(() => /** @type {any} */ (window).__started);
}

/**
 * Goes to a conversation by its address, and the time until its newest item is painted.
 * @param {import('@playwright/test').Page} page  @param {string} threadId  @param {string} lastKey
 * @returns {Promise<{ ms: number, longest: number }>}
 */
export function open(page, threadId, lastKey) {
  return page.evaluate(
    ([t, k]) =>
      new Promise((done) => {
        const w = /** @type {any} */ (window);
        w.__watch();
        const t0 = performance.now();
        location.hash = `#/t/${t}`;
        const look = () => {
          if (!document.querySelector(`.transcript[data-thread="${t}"] > [data-key="${k}"]`)) return requestAnimationFrame(look);
          w.__painted().then(() => done({ ms: performance.now() - t0, longest: w.__longest() }));
        };
        look();
      }),
    [threadId, lastKey],
  );
}

/**
 * Types n keys into the composer, one at a time, and each one’s time from its keydown to the paint after it.
 * @param {import('@playwright/test').Page} page  @param {number} n
 */
export async function keys(page, n) {
  const composer = page.locator('#composer-input');
  await composer.click();
  const out = [];
  for (let i = 0; i < n; i++) {
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.__watch();
      w.__key = new Promise((done) =>
        addEventListener('keydown', (e) => w.__painted().then(() => done({ ms: performance.now() - e.timeStamp, longest: w.__longest() })), {
          once: true,
          capture: true,
        }),
      );
    });
    await page.keyboard.press('a');
    out.push(await page.evaluate(() => /** @type {any} */ (window).__key));
  }
  await composer.fill('');
  return out;
}

/**
 * A new message arriving while you follow: the time from the server taking it to its paint, n times. post adds one.
 * @param {import('@playwright/test').Page} page  @param {number} n  @param {() => { id: string }} post
 */
export async function arrivals(page, n, post) {
  const out = [];
  for (let i = 0; i < n; i++) {
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      const t = /** @type {Element} */ (document.querySelector('#main.transcript'));
      w.__watch();
      w.__arrived = new Promise((done) => {
        const seen = new MutationObserver((changes) => {
          if (!changes.some((c) => [...c.addedNodes].some((a) => a instanceof Element && a.matches('.item')))) return;
          seen.disconnect();
          w.__painted().then(() => done({ at: performance.timeOrigin + performance.now(), longest: w.__longest() }));
        });
        seen.observe(t, { childList: true });
      });
    });
    const at = performance.timeOrigin + performance.now();
    post();
    const got = /** @type {{ at: number, longest: number }} */ (await page.evaluate(() => /** @type {any} */ (window).__arrived));
    out.push({ ms: got.at - at, longest: got.longest });
  }
  return out;
}

/**
 * Scrolls up one screen n times with the wheel: the time from each wheel event to the paint after the scroll it made.
 * between waits for the page to hold still.
 * @param {import('@playwright/test').Page} page  @param {number} n  @param {() => Promise<void>} between
 */
export async function scrolls(page, n, between) {
  // Over the transcript’s left edge, so no app’s frame or nested scroller takes the wheel.
  const size = /** @type {{ width: number, height: number }} */ (page.viewportSize());
  const box = /** @type {{ x: number }} */ (await page.locator('#main.transcript').boundingBox());
  await page.mouse.move(box.x + 2, size.height / 2);
  const out = [];
  for (let i = 0; i < n; i++) {
    await between();
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.__watch();
      let from = 0;
      addEventListener('wheel', (e) => (from = e.timeStamp), { once: true, capture: true, passive: true });
      // A scroll of the page’s own, before the wheel is heard, isn’t the one measured.
      w.__scrolled = new Promise((done) => {
        const scrolled = () => {
          if (!from) return;
          removeEventListener('scroll', scrolled, true);
          w.__painted().then(() => done({ ms: performance.now() - from, longest: w.__longest() }));
        };
        addEventListener('scroll', scrolled, { capture: true, passive: true });
      });
    });
    await page.mouse.wheel(0, -size.height);
    out.push(/** @type {{ ms: number, longest: number }} */ (await page.evaluate(() => /** @type {any} */ (window).__scrolled)));
  }
  return out;
}

/** The elements on the whole page now. @param {import('@playwright/test').Page} page */
export const elements = (page) => page.evaluate(() => document.getElementsByTagName('*').length);

const ticks = () =>
  cpus().reduce((a, c) => ({ idle: a.idle + c.times.idle, all: a.all + Object.values(c.times).reduce((n, t) => n + t, 0) }), { idle: 0, all: 0 });

/**
 * Starts recording a run’s conditions; the function it returns gives the load at both ends, the CPU’s idle share, and the
 * lag POSTBOX_STREAM_LAG held every event back by, read as server/live-streams.mjs reads it. CI’s late pass sets 300 ms,
 * which adds about that to each timing that waits on an event, so a report that left it out would read as a slow page.
 * @param {{ env?: Record<string, string | undefined> }} [o]
 */
export function conditions({ env = process.env } = {}) {
  const before = ticks();
  const load = loadavg()[0];
  const lag = Number(env.POSTBOX_STREAM_LAG) || 0;
  return () => {
    const after = ticks();
    const idle = after.all === before.all ? null : Math.round((100 * (after.idle - before.idle)) / (after.all - before.all));
    return { loadStart: +load.toFixed(2), loadEnd: +loadavg()[0].toFixed(2), cpuIdlePercent: idle, ...(lag > 0 ? { streamLagMs: lag } : {}) };
  };
}
