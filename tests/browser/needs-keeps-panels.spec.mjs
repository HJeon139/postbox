// #2871: going to what needs you leaves the panels you had open: the thread beside the conversation, and the left panel
// where it and the pane both fit (designs/architecture/front-end.md, “The right pane” and “Room for the conversation”).

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { landed, longRoom, uncovered } from './message-address.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('needs-keeps-panels');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1440, height: 900 } });

/** A thread on one of the room’s messages, with a reply in it. */
function threadIn({ t, se, items }, n) {
  const id = app.rt.startTopic(t.id, items.at(n).id).threadId;
  const reply = arrange.post(app.rt, id, { kind: 'agent', sessionId: se.id, handle: 'researcher', text: `In thread ${n}.`, status: 'done' });
  return { id, reply };
}

/** These agents alone need you, each for its item, oldest first. @param {{ se: any, itemId: string, threadId?: string }[]} asks */
function onlyNeed(asks) {
  const { rt } = app;
  for (const other of Object.values(rt.store.state.sessions)) if (other.needs) arrange.setSession(rt, other.id, { state: 'idle', needs: null });
  for (const { se, ...ask } of asks) arrange.setSession(rt, se.id, { state: 'needs', needs: { kind: 'block', text: 'Pick one', ...ask } });
}

const next = (page) => page.locator('#next-needs').click();
const rail = (page) => page.locator('#rail-toggle');
const thread = (page) => page.locator('#right-pane .sp-head');

test('#2871 going to an ask in the conversation keeps the thread open beside it, its draft and the left panel', async ({ page }) => {
  const room = longRoom(app, 'Panels, ask here');
  const topic = threadIn(room, -1);
  const ask = room.items[5].id;
  onlyNeed([{ se: room.se, itemId: ask }]);
  await page.goto(`${app.origin}/#/t/${room.t.id}/side/${topic.id}`);
  await synced(page, app);
  const draft = page.locator('#right-pane').getByRole('textbox').first();
  await draft.fill('Half a thought');
  await next(page);
  await expect.poll(() => landed(page, ask), { message: 'on the ask' }).toBe('landed');
  await expect(thread(page)).toBeVisible();
  await expect(draft).toHaveValue('Half a thought');
  await expect(rail(page)).toHaveAttribute('aria-pressed', 'true');
  // The address names the message’s own place, so a reload lands on it again, with the thread still beside it.
  await page.reload();
  await synced(page, app);
  await expect.poll(() => landed(page, ask), { message: 'on the ask after a reload' }).toBe('landed');
  await expect(thread(page)).toBeVisible();
});

test('#2871 a thread in full screen goes back to the pane, so it doesn’t cover the ask', async ({ page }) => {
  const room = longRoom(app, 'Panels, full screen');
  const topic = threadIn(room, -1);
  const ask = room.items[5].id;
  onlyNeed([{ se: room.se, itemId: ask }]);
  await page.goto(`${app.origin}/#/t/${room.t.id}/side/${topic.id}?full=thread`);
  await synced(page, app);
  await page.keyboard.press('Control+j');
  await expect.poll(() => uncovered(page, ask), { message: 'the ask in view, with nothing over it' }).toBe(true);
  await expect(thread(page)).toBeVisible();
});

test('#2871 with a thread kept open, pressing again moves on to the next ask', async ({ page }) => {
  const { rt } = app;
  const room = longRoom(app, 'Panels, two asks');
  const topic = threadIn(room, -1);
  const other = longRoom(app, 'Panels, the other ask');
  onlyNeed([
    { se: room.se, itemId: room.items[5].id },
    { se: other.se, itemId: other.items[7].id },
  ]);
  await page.goto(`${app.origin}/#/t/${room.t.id}/side/${topic.id}`);
  await synced(page, app);
  await next(page);
  await expect.poll(() => landed(page, room.items[5].id), { message: 'on the first ask' }).toBe('landed');
  await next(page);
  await expect.poll(() => landed(page, other.items[7].id), { message: 'on the next ask' }).toBe('landed');
  expect(rt.store.state.sessions[other.se.id].needs?.itemId).toBe(other.items[7].id);
});

test('#2871 where the thread has no room beside the conversation, going to the ask shows the ask', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  const room = longRoom(app, 'Panels, narrow');
  const topic = threadIn(room, -1);
  const ask = room.items[5].id;
  onlyNeed([{ se: room.se, itemId: ask }]);
  await page.goto(`${app.origin}/#/t/${room.t.id}/side/${topic.id}`);
  await synced(page, app);
  await page.keyboard.press('Control+j');
  await expect.poll(() => uncovered(page, ask), { message: 'the ask in view, with nothing over it' }).toBe(true);
  // An address made in a wider window, opened here, shows the message too.
  await page.goto(`${app.origin}/#/t/${room.t.id}/side/${topic.id}?m=${ask}&in=room`);
  await page.reload();
  await synced(page, app);
  await expect.poll(() => uncovered(page, ask), { message: 'the message in view, with nothing over it' }).toBe(true);
});

test('#2871 a thread opened by hand since doesn’t make the next press skip the ask', async ({ page }) => {
  const room = longRoom(app, 'Panels, a thread since');
  const topic = threadIn(room, -1);
  const other = longRoom(app, 'Panels, another room');
  onlyNeed([
    { se: room.se, itemId: room.items[5].id },
    { se: other.se, itemId: other.items[7].id },
  ]);
  await page.goto(`${app.origin}/#/t/${room.t.id}`);
  await synced(page, app);
  await next(page);
  await expect.poll(() => landed(page, room.items[5].id), { message: 'on the ask' }).toBe('landed');
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `#/t/${room.t.id}/side/${topic.id}`);
  await expect(thread(page)).toBeVisible();
  await next(page);
  await expect(page, 'back to this room’s ask').toHaveURL(new RegExp(`#/t/${room.t.id}/side/${topic.id}\\?m=${room.items[5].id}&in=room$`));
});

test('#2871 a jump with a thread already open leaves the pane as wide as it could be dragged', async ({ page }) => {
  const room = longRoom(app, 'Panels, pane width');
  const topic = threadIn(room, -1);
  onlyNeed([{ se: room.se, itemId: room.items[5].id }]);
  await page.goto(`${app.origin}/#/t/${room.t.id}/side/${topic.id}`);
  await synced(page, app);
  const most = () => page.getByRole('separator', { name: 'Resize the pane' }).getAttribute('aria-valuemax');
  const before = await most();
  await next(page);
  await expect.poll(() => landed(page, room.items[5].id), { message: 'on the ask' }).toBe('landed');
  expect(await most()).toBe(before);
});

for (const [where, elsewhere] of /** @type {const} */ ([
  ['this conversation', false],
  ['another conversation', true],
]))
  test(`#2871 going to an ask in a thread of ${where} leaves the left panel showing where both fit`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const room = longRoom(app, `Panels, ask in a thread of ${where}`);
    const topic = threadIn(room, -1);
    const from = elsewhere ? longRoom(app, 'Panels, from elsewhere') : room;
    onlyNeed([{ se: room.se, itemId: topic.reply.id, threadId: topic.id }]);
    await page.goto(`${app.origin}/#/t/${from.t.id}`);
    await synced(page, app);
    await expect(rail(page)).toHaveAttribute('aria-pressed', 'true');
    await next(page);
    await expect.poll(() => landed(page, topic.reply.id), { message: 'on the ask' }).toBe('landed');
    await expect(rail(page)).toHaveAttribute('aria-pressed', 'true');
    const main = await page.locator('.app > .main').boundingBox();
    expect(main?.width, 'the conversation keeps its narrowest').toBeGreaterThanOrEqual(640);
  });
