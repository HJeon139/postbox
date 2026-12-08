// A burst of item events into a room you follow costs the page by frames, not by events (#2114). Each new item and
// each reply drawn again read the gap to the end (follow(), the redraw’s note) or asked whether a node was drawn
// (keepDrawn’s checkVisibility), and each read laid out or restyled the whole page: one event cost 6 to 7 ms, and ten
// busy agents left the page no frame. Streamed words and an agent’s steps already cost by frames: #2083’s audit timed
// each at 25 events a second, about one a frame, where every event costs a frame’s layout. Chromium counts the page’s layouts and style recalculations (the DevTools
// protocol’s Performance.getMetrics); with one task an event, as the stream delivers them, each event read once.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

// Tracing is off: its snapshots lay out skipped items on their own, which Chromium counts (follow-layout-cost.spec.mjs).
test.use({ trace: 'off' });

const BURST = 60;
// A room within the window’s ceiling mounts whole, and skips items off screen; one past it is held by the window
// (#866), as the issue’s rooms of 3,000 and 28,000 items were.
const ROOMS = /** @type {const} */ ([
  ['whole', 60],
  ['in the window', 600],
]);

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let projectId = '';
test.beforeAll(async () => {
  app = await startPostbox('burst-layout-cost');
  projectId = Object.values(app.rt.store.state.projects)[0].id;
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

// An agent left working, its reply still streaming, keeps the page restyling each frame for its indicators; the
// counts start before a burst is sent, so with the stream late a later test counted those frames too.
const toSettle = /** @type {(() => void)[]} */ ([]);
test.afterEach(() => {
  for (const settle of toSettle.splice(0)) settle();
});

/**
 * Counts the page’s frames from the burst’s first event reaching it, not from its sending: with the stream late, the
 * frames spent waiting would raise the bound until one layout an event passed (#2124’s review).
 * @param {import('@playwright/test').Page} page
 */
const countFrames = (page) =>
  page.evaluate(async () => {
    const w = /** @type {any} */ (window);
    const { client } = await import('/app/js/client.mjs');
    // Each test’s burst says one of these; an event of an earlier test’s, late with the stream, says none.
    const burst = /Burst \d|drawn again|word\d|Bash: step/;
    w.pbFrames = 0;
    w.pbArrived = null;
    w.pbOff = client.on((/** @type {{ data?: unknown }} */ e) => {
      if (w.pbArrived === null && burst.test(JSON.stringify(e.data ?? null))) w.pbArrived = w.pbFrames;
    });
    w.pbCounting = true;
    const tick = () => {
      w.pbFrames++;
      if (w.pbCounting) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

/** Stops counting, and gives the frames drawn since the burst arrived. @param {import('@playwright/test').Page} page */
const framesSinceArrival = (page) =>
  page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.pbCounting = false;
    w.pbOff();
    return w.pbFrames - (w.pbArrived ?? 0);
  });

/**
 * A followed room of n items, open in the page, and what a burst into it costs: `burst` sends it, and `cost` waits
 * until `done`, then two frames more, where the view follows what the burst changed, and gives the page’s layouts and
 * style recalculations over that time, and the frames it drew from the burst’s arrival. With `agent`, the room has an agent, and its newest
 * item is that agent’s reply, still streaming.
 * @param {import('@playwright/test').Page} page @param {string} title @param {number} n @param {{ agent?: boolean }} [o]
 */
async function followed(page, title, n, { agent = false } = {}) {
  const slug = title.replace(/\W/g, '');
  const personaIds = agent ? [arrange.persona(app.rt, 'researcher').id] : [];
  const room = app.rt.createThread({ projectId, title, personaIds }).id;
  for (let i = 0; i < n; i++) app.store.emit('item.add', { threadId: room, item: { id: `it_${slug}${i}`, at: Date.now(), kind: 'user', text: `Line ${i}` } });
  const se = agent ? arrange.sessionsIn(app.rt, room)[0] : null;
  const reply = se
    ? arrange.post(app.rt, room, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text: 'Starting. ', status: 'streaming' })
    : null;
  if (se && reply)
    toSettle.push(() => {
      app.store.emit('item.patch', { threadId: room, id: reply.id, patch: { status: 'done' } });
      arrange.setSession(app.rt, se.id, { state: 'idle', currentStep: '' });
    });
  await page.goto(`${app.origin}/#/t/${room}`);
  await synced(page, app);
  await settled(page);
  await expect(page.locator('#main')).toHaveAttribute('data-view-mode', 'following');
  // Held by the window past its ceiling (window-limits.mjs), else whole, skipping what’s off screen.
  if (n > 240) await expect(page.locator('#main')).toHaveAttribute('data-window', 'on');
  else await expect(page.locator('#main')).toHaveClass(/cv-skip/);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => {
    const all = (await cdp.send('Performance.getMetrics')).metrics;
    const of = (/** @type {string} */ name) => all.find((m) => m.name === name)?.value ?? 0;
    return { layouts: of('LayoutCount'), styles: of('RecalcStyleCount') };
  };
  const before = await metrics();
  await countFrames(page);
  /** @param {() => Promise<boolean>} done */
  const cost = async (done) => {
    await expect.poll(done, { message: 'the burst reached the page' }).toBe(true);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const after = await metrics();
    const frames = await framesSinceArrival(page);
    return { layouts: after.layouts - before.layouts, styles: after.styles - before.styles, frames };
  };
  return { room, slug, cost, se, reply };
}

/** What a burst may cost: a layout and a style recalculation or two a frame, and a few more as it settles. */
function bounded(/** @type {{ layouts: number, styles: number, frames: number }} */ c, /** @type {string} */ what) {
  test.info().annotations.push({ type: 'measured', description: `${what}: ${c.layouts} layouts, ${c.styles} style recalculations, ${c.frames} frames` });
  expect(c.frames, 'frames counted while the burst landed').toBeGreaterThan(0);
  expect.soft(c.layouts, `layouts for ${what}, over ${c.frames} frames`).toBeLessThanOrEqual(2 * c.frames + 4);
  expect.soft(c.styles, `style recalculations for ${what}, over ${c.frames} frames`).toBeLessThanOrEqual(2 * c.frames + 4);
}

for (const [kind, n] of ROOMS) {
  test(`#2114 a burst of new items into a followed room costs the page by frames, not by item, ${kind}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the counts come from Chromium’s DevTools protocol');
    const { room, slug, cost } = await followed(page, `adds ${kind}`, n);
    const last = `it_${slug}burst${BURST - 1}`;
    for (let i = 0; i < BURST; i++)
      app.store.emit('item.add', { threadId: room, item: { id: `it_${slug}burst${i}`, at: Date.now(), kind: 'user', text: `Burst ${i}` } });
    const c = await cost(() =>
      page
        .locator(`[data-key="${last}"]`)
        .count()
        .then((k) => k === 1),
    );
    bounded(c, `${BURST} new items`);
    await settled(page);
    await expect(page.locator('#main')).toHaveAttribute('data-view-mode', 'following');
    await expect(page.locator(`[data-key="${last}"]`)).toBeInViewport();
  });

  test(`#2114 a burst of replies drawn again in a followed room costs the page by frames, not by redraw, ${kind}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the counts come from Chromium’s DevTools protocol');
    const { room, slug, cost } = await followed(page, `redraws ${kind}`, n);
    const id = `it_${slug}${n - 1}`;
    for (let i = 0; i < BURST; i++) app.store.emit('item.patch', { threadId: room, id, patch: { text: `Line ${n - 1}, drawn again ${i}` } });
    const c = await cost(() =>
      page
        .locator(`[data-key="${id}"]`)
        .textContent()
        .then((t) => !!t?.includes(`drawn again ${BURST - 1}`)),
    );
    bounded(c, `${BURST} redraws`);
    await settled(page);
    await expect(page.locator('#main')).toHaveAttribute('data-view-mode', 'following');
    await expect(page.locator(`[data-key="${id}"]`)).toBeInViewport();
  });

  test(`#2114 a burst of streamed words in a followed room costs the page by frames, not by word, ${kind}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the counts come from Chromium’s DevTools protocol');
    const { room, cost, reply } = await followed(page, `words ${kind}`, n, { agent: true });
    const id = /** @type {{ id: string }} */ (reply).id;
    for (let i = 0; i < BURST; i++) app.store.emit('item.text', { threadId: room, id, text: `word${i} ` });
    const c = await cost(() =>
      page
        .locator(`[data-key="${id}"]`)
        .textContent()
        .then((t) => !!t?.includes(`word${BURST - 1}`)),
    );
    bounded(c, `${BURST} streamed words`);
    await settled(page);
    await expect(page.locator('#main')).toHaveAttribute('data-view-mode', 'following');
  });

  test(`#2114 a burst of an agent’s steps in a followed room costs the page by frames, not by step, ${kind}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the counts come from Chromium’s DevTools protocol');
    const { cost, se } = await followed(page, `steps ${kind}`, n, { agent: true });
    const sid = /** @type {{ id: string }} */ (se).id;
    // The rail, the top bar and the working rows each draw the agent’s current step (#2083’s row for session.patch).
    for (let i = 0; i < BURST; i++) app.store.emit('session.patch', { id: sid, patch: { state: 'tool', currentStep: `Bash: step ${i}` } });
    const c = await cost(() => page.evaluate((s) => document.body.textContent?.includes(s) ?? false, `step ${BURST - 1}`));
    bounded(c, `${BURST} steps`);
    await settled(page);
    await expect(page.locator('#main')).toHaveAttribute('data-view-mode', 'following');
  });
}
