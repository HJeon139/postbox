// Home and a jump to what an agent needs, while the range above is still in flight (#2101’s review). Asking ahead
// keeps a load past an edge in flight for most of a scroll up, and the items kept for Home and around an open ask are
// placed past it. Two ways that went wrong: a reload queued behind the held load put the latest range back over the
// first items Home had placed, and a jump waited in the queue behind the load before it looked at what was kept.

import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { COUNT, heldAbove, loadsOf, open, upUntilAsked } from './scroll-ahead-fixture.mjs';

// Tracing is off: its snapshot of the page at each action lays out what the browser skips, in a room this long.
test.use({ trace: 'off' });

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('scroll-ahead-kept');
  // An agent that asks a choice when it’s spoken to, and then waits for the answer.
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    folderFor: async () => app.root,
    async deliver(_session, message, ctx) {
      if (message.kind === 'lint') return;
      const options = [
        { id: 'a', label: 'The papers' },
        { id: 'b', label: 'The notes' },
      ];
      ctx.tools.show_block({ block: { id: 'which', type: 'choice', version: 1, title: 'Which source first?', fallback: 'Which source first?', options } });
      ctx.text('I asked.');
    },
  });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const onScreen = (page, itemId) =>
  page.evaluate((id) => {
    const b = document.querySelector(`[data-key="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    return !!b && b.bottom > 0 && b.top < innerHeight && b.height > 0;
  }, itemId);
const firstLoaded = (page, t) => page.evaluate(async (id) => (await import('/app/js/client.mjs')).client.state.items[id][0].id, t.id);

test('#2101 Home stays on the first items when a reload was queued behind the range in flight', async ({ page }) => {
  const t = await open(app, page, 'Home and a queued reload');
  const above = await heldAbove(page);
  await upUntilAsked(page, above);
  const list = app.store.items(t.id);
  const first = list[0].id;
  // An item the page doesn’t hold moves to the end the range holds: the latest range is asked for again, behind the
  // load that is held.
  const latest = [];
  page.on('request', (r) => {
    if (/\/items\?limit=/.test(r.url())) latest.push(r.url());
  });
  arrange.moveToEnd(app.rt, t.id, list[1000].id, { id: 'it_stub_moved', kind: 'moved' }, {});
  await synced(page, app);
  await page.keyboard.press('Home');
  above.letGo();
  await expect.poll(() => latest.length, { message: 'the queued reload ran' }).toBe(1);
  await expect.poll(() => page.evaluate(async (id) => (await import('/app/js/client.mjs')).client.ranges.get(id)?.loads, t.id)).toBe(0);
  // Home was the last thing asked for: once every load has landed, the first items are what the page holds and shows.
  await expect.poll(() => firstLoaded(page, t), { message: 'the range starts at the first item' }).toBe(first);
  await synced(page, app);
  await expect(page.locator(`#main > [data-key="${first}"]`)).toBeInViewport();
});

test('#2101 a jump to what an agent needs doesn’t wait for the range in flight, when its items were kept', async ({ page }) => {
  // The ask is 1,500 items back in a room of 3,000, so the page opens with the items around it kept apart.
  const persona = app.rt.createPersona({ handle: `asker${Date.now() % 10000}`, backend: 'claude-code', permissionMode: 'auto', tools: [] });
  const room = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: 'Asked far back', personaIds: [persona.id] });
  seedBigRoom(app.store, room.id, { count: COUNT / 2, seed: 21 });
  app.rt.sendMessage(room.id, { text: `@${persona.handle} where do we start?` });
  await expect.poll(() => arrange.liveTurns(app.rt) + arrange.exitingTurns(app.rt), { message: 'the agent to ask' }).toBe(0);
  // After it, as many again, each with an id of its own: a second seeded batch would repeat the first one’s ids.
  for (let i = 0; i < COUNT / 2; i++) arrange.post(app.rt, room.id, { kind: 'user', text: `Note ${i}: nothing here needs anyone yet.` });
  await app.store.flush();
  const need = Object.values(app.store.state.sessions).find((se) => se.handle === persona.handle)?.needs;
  expect(need?.itemId, 'the agent needs an answer to its card').toBeTruthy();
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const last = app.store.items(room.id).at(-1).id;
  await page.waitForFunction((k) => !!document.querySelector(`#main > [data-key="${k}"]`), last, { polling: 'raf' });
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  await page.mouse.move(640, 400);
  const above = await heldAbove(page);
  await upUntilAsked(page, above);
  await page.locator('#next-needs').click();
  // The range above is still held: the card is there from what was kept around it, with no load of its own.
  await expect.poll(() => onScreen(page, need.itemId), { message: 'the card on screen while the range is held', timeout: 3000 }).toBe(true);
  expect(above.seen(), 'and nothing was asked for behind the held load').toBe(1);
  above.letGo();
  await expect.poll(() => page.evaluate(async (id) => (await import('/app/js/client.mjs')).client.ranges.get(id)?.loads, room.id)).toBe(0);
  await synced(page, app);
  expect(await onScreen(page, need.itemId), 'the card stays on screen when the held range lands').toBe(true);
});

/** Turns of the wheel up, a frame apart, until the view is at the top and then `more` turns past it, which move nothing. */
async function wheelToTop(page, more = 0) {
  for (let i = 0; i < 400 && (await page.evaluate(() => scrollY)) > 0; i++) {
    await page.mouse.wheel(0, -600);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  for (let i = 0; i < more; i++) {
    await page.mouse.wheel(0, -300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
}

test('#2101 the range above is asked for again once a load let go for Home and End has landed, with the view at the top', async ({ page }) => {
  const t = await open(app, page, 'Asked again');
  const above = await heldAbove(page);
  await upUntilAsked(page, above);
  // Home, then End, while the range above is held: the newest items are kept ones, placed past it.
  const first = app.store.items(t.id)[0].id;
  await page.keyboard.press('Home');
  await expect.poll(() => firstLoaded(page, t)).toBe(first);
  await page.keyboard.press('End');
  await expect.poll(() => firstLoaded(page, t), { message: 'the newest range, from what End kept' }).not.toBe(first);
  await synced(page, app);
  // By the wheel to the top of the newest range: the range above is the one held, so nothing more is asked for.
  await wheelToTop(page, 3);
  expect(above.seen(), 'only the held load, while it’s held').toBe(1);
  // It lands on a range that’s gone and is let go. At the top a wheel moves nothing and fires no scroll event, so
  // the page asks for the range above again by itself, or the view sits at a wall. Nothing here scrolls: once the
  // range above joins, the view is no longer at the top, and a wheel would go on through the whole room.
  above.letGo();
  await expect.poll(above.seen, { message: 'the range above asked for again' }).toBeGreaterThan(1);
  await expect.poll(() => loadsOf(page, t)).toBe(0);
});

test('#2101 Home goes past the range in flight after a reload of the latest range has run', async ({ page }) => {
  const t = await open(app, page, 'Home after a reload');
  const list = app.store.items(t.id);
  // An item the page doesn’t hold moves to the end: the latest range is loaded again, and done with.
  const latest = [];
  page.on('requestfinished', (r) => {
    if (/\/items\?limit=/.test(r.url())) latest.push(r.url());
  });
  arrange.moveToEnd(app.rt, t.id, list[1000].id, { id: 'it_stub_reload', kind: 'moved' }, {});
  await expect.poll(() => latest.length, { message: 'the reload ran' }).toBe(1);
  await expect.poll(() => loadsOf(page, t)).toBe(0);
  // Then up until the range above is asked for, and held: Home doesn’t wait for it, nor for the reload long done.
  const above = await heldAbove(page);
  await upUntilAsked(page, above);
  await page.keyboard.press('Home');
  await expect(page.locator(`#main > [data-key="${list[0].id}"]`), 'the first item, while the range above is held').toBeInViewport({ timeout: 3000 });
  above.letGo();
  await expect.poll(() => loadsOf(page, t)).toBe(0);
});
