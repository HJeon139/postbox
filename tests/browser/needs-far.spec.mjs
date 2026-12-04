// The top bar’s “needs you” for a card far back in a long room (#2100). Two cases failed on a seeded store, each
// ending in “That message isn’t here” about a card that exists. One: the card’s agent was at work in another thread,
// which another agent had woken it in, and the jump went to that thread. Two: the card was in a thread of another
// room, and its load was slow, so the jump gave up after its 3 s. Here the first is arranged with a held turn and the
// second with the items route behind a latch and the page’s clock moved on, never a wait. A card that doesn’t exist
// still says so.

import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** Items before and after each card: enough for the transcript window and several ranges of 200. */
const BEFORE = 1500;
const AFTER = 2000;

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** Each held turn’s release. @type {(() => void)[]} */
const releases = [];
/** What an agent’s turn does, by its handle. @type {Map<string, (ctx: any) => Promise<void>>} */
const scripts = new Map();
const choice = (handle) => ({
  ...{ id: `ask-${handle}`, type: 'choice', version: 1, title: `${handle}: which source first?`, fallback: `@${handle}: which source first?` },
  options: [
    { id: 'a', label: 'The papers' },
    { id: 'b', label: 'The notes' },
  ],
});
const asks = async (ctx, handle) => {
  ctx.tools.show_block({ block: choice(handle) });
  ctx.text('I asked.');
};

test.beforeAll(async () => {
  app = await startPostbox('needs-far');
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    folderFor: async () => app.root,
    async deliver(session, message, ctx) {
      if (message.kind === 'lint') return;
      await scripts.get(session.handle)?.(ctx);
    },
  });
  app.store.emit('project', { id: 'pr_far', name: 'Far', folder: app.root });
});
// A turn one case held open is let go before the next waits for the agents to finish.
test.afterEach(() => {
  for (const release of releases.splice(0)) release();
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const idle = () => expect.poll(() => arrange.liveTurns(app.rt) + arrange.exitingTurns(app.rt), { message: 'the agents to finish' }).toBe(0);
/** The store with nothing held behind a snapshot, so what was written is what a reader finds. */
async function written() {
  await app.store.flush();
  await expect.poll(() => app.store.snapshotting || app.store.held, { message: 'the store to settle' }).toBeFalsy();
}
const sessionOf = (handle) => Object.values(app.store.state.sessions).find((se) => se.handle === handle);
async function fill(threadId, count, seed) {
  await written();
  seedBigRoom(app.store, threadId, { count, seed });
  await written();
}

let rooms = 0;
/** A room with an agent that asks, among `count` items, and a short room to come from. */
async function roomWith(handle) {
  const n = ++rooms;
  const persona = app.rt.createPersona({ handle, backend: 'claude-code', permissionMode: 'auto', tools: [] });
  const room = app.rt.createThread({ projectId: 'pr_far', title: `Far ${n}`, personaIds: [persona.id] });
  const other = app.rt.createThread({ projectId: 'pr_far', title: `Elsewhere ${n}`, personaIds: [] });
  await written();
  arrange.post(app.rt, other.id, { kind: 'user', text: 'A short room.' });
  return { room, other };
}

/** Only this agent needs you, so the top bar’s button goes to its card. */
function onlyNeed(handle) {
  for (const se of Object.values(app.store.state.sessions)) if (se.handle !== handle && se.needs) arrange.setSession(app.rt, se.id, { needs: null });
}

/** Opens a room at its end. */
async function open(page, thread) {
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  await expect(page.locator('#main > .item').last()).toBeVisible();
}

/** Whether the card is on screen with the keyboard in it. */
const landed = (page, itemId) =>
  page.evaluate((id) => {
    const node = document.querySelector(`[data-key="${CSS.escape(id)}"]`);
    const b = node?.getBoundingClientRect();
    return !!node && !!b && b.bottom > 0 && b.top < innerHeight && b.height > 0 && node.contains(document.activeElement);
  }, itemId);
const notHere = (page) => page.locator('.toast').filter({ hasText: 'That message isn’t here' });

for (const from of ['inside its room', 'another room'])
  test(`#2100 a card in the room is reached from ${from} while its agent works in a thread another agent woke it in`, async ({ page }) => {
    const handle = `away${rooms + 1}`;
    const { room, other } = await roomWith(handle);
    scripts.set(handle, (ctx) => asks(ctx, handle));
    await fill(room.id, BEFORE, 1);
    app.rt.sendMessage(room.id, { text: `@${handle} where do we start?` });
    await idle();
    await fill(room.id, AFTER, 2);
    // Another agent wakes it in a topic thread: a turn that doesn’t clear its need, held open.
    const topic = app.rt.startTopic(room.id, app.store.items(room.id)[BEFORE + 500].id);
    await written();
    scripts.set(handle, async (ctx) => {
      ctx.text('Working in the thread.');
      await new Promise((go) => releases.push(() => go(undefined)));
    });
    arrange.deliver(app.rt, sessionOf(handle).id, { kind: 'agent', from: '@researcher', text: 'Can you look at this here?' }, { threadId: topic.threadId });
    await expect.poll(() => sessionOf(handle).sideTurn?.threadId, { message: 'its turn runs in the thread' }).toBe(topic.threadId);
    const need = sessionOf(handle).needs;
    expect(need, 'the card in the room still needs you, and names no thread').toMatchObject({ kind: 'block' });
    expect(need.threadId).toBeUndefined();
    onlyNeed(handle);
    await open(page, from === 'another room' ? other : room);
    await page.locator('#next-needs').click();
    await expect.poll(() => landed(page, need.itemId), { message: 'the card on screen, with the keyboard in it' }).toBe(true);
    await expect(notHere(page)).toHaveCount(0);
    expect(new URL(page.url()).hash, 'the room, not the thread its agent works in').toBe(`#/t/${room.id}?m=${need.itemId}`);
  });

test('#2100 a card in a thread of another room is reached however slow its load is', async ({ page }) => {
  const handle = `slow${rooms + 1}`;
  const { room, other } = await roomWith(handle);
  scripts.set(handle, (ctx) => asks(ctx, handle));
  await fill(room.id, BEFORE, 3);
  const topic = app.rt.startTopic(room.id, app.store.items(room.id)[700].id);
  await written();
  await fill(topic.threadId, BEFORE, 4);
  app.rt.sendMessage(topic.threadId, { text: `@${handle} where do we start?` });
  await idle();
  await fill(topic.threadId, AFTER, 5);
  const need = sessionOf(handle).needs;
  expect(need).toMatchObject({ kind: 'block', threadId: topic.threadId });
  onlyNeed(handle);
  await page.clock.install();
  await open(page, other);
  // Every load of items waits behind a latch from here on, while the page’s clock moves past the old bounds.
  const waiting = [];
  let held = true;
  await page.route('**/api/threads/*/items*', async (route) => {
    if (held) await new Promise((go) => waiting.push(go));
    await route.continue();
  });
  await page.locator('#next-needs').click();
  await expect.poll(() => waiting.length, { message: 'the room’s load is asked for, and held' }).toBeGreaterThan(0);
  await page.clock.fastForward(10_000);
  await expect(notHere(page), 'no word that it isn’t here while it loads').toHaveCount(0);
  held = false;
  for (const go of waiting.splice(0)) go(undefined);
  await expect.poll(() => landed(page, need.itemId), { message: 'the card on screen, with the keyboard in it', timeout: 15_000 }).toBe(true);
  await expect(notHere(page)).toHaveCount(0);
});

test('#2100 a card that no longer exists says so, and the room stays as it was', async ({ page }) => {
  const handle = `gone${rooms + 1}`;
  const { room } = await roomWith(handle);
  await fill(room.id, BEFORE, 6);
  arrange.setSession(app.rt, sessionOf(handle).id, { needs: { kind: 'block', itemId: 'it_nosuchcard', text: 'A card that was deleted' }, state: 'needs' });
  onlyNeed(handle);
  await open(page, room);
  allowPageError(page, /404|Failed to load resource/);
  await page.locator('#next-needs').click();
  await expect(notHere(page), 'said plainly').toBeVisible();
  await expect(page.locator('#main > .item').last(), 'the room is still drawn').toBeVisible();
});

test('#2100 a message whose load fails says the load failed, not that the message is gone', async ({ page }) => {
  const { room } = await roomWith(`fails${rooms + 1}`);
  await fill(room.id, AFTER, 7);
  await open(page, room);
  allowPageError(page, /500|Failed to load resource/);
  await page.route('**/api/threads/*/items?around=*', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong on the server.' }) }),
  );
  // An item the page holds nowhere: the room’s middle, which only a load around it brings.
  const middle = app.store.items(room.id)[1000].id;
  await page.evaluate(([id, t]) => import('/app/js/needs-nav.mjs').then((m) => m.goToItem(id, t)), [middle, room.id]);
  await expect(page.locator('.toast').filter({ hasText: 'That message didn’t load' })).toBeVisible();
  await expect(notHere(page)).toHaveCount(0);
});

/** A card that asks, far back in a topic thread of a long room, and a short room to come from; only it needs you. */
async function cardInAThread(handle) {
  const { room, other } = await roomWith(handle);
  scripts.set(handle, (ctx) => asks(ctx, handle));
  await fill(room.id, BEFORE, 8);
  const topic = app.rt.startTopic(room.id, app.store.items(room.id)[700].id);
  await written();
  await fill(topic.threadId, 400, 9);
  app.rt.sendMessage(topic.threadId, { text: `@${handle} where do we start?` });
  await idle();
  await fill(topic.threadId, 600, 10);
  onlyNeed(handle);
  return { room, other, topic, need: sessionOf(handle).needs };
}

/** Holds every load of items until let go. */
async function heldLoads(page) {
  const waiting = [];
  let open = false;
  await page.route('**/api/threads/*/items*', async (route) => {
    if (!open) await new Promise((go) => waiting.push(go));
    await route.continue();
  });
  return {
    asked: () => waiting.length,
    letGo: () => {
      open = true;
      for (const go of waiting.splice(0)) go(undefined);
    },
  };
}

const onScreen = (page, itemId) =>
  page.evaluate((id) => {
    const b = document.querySelector(`[data-key="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    return !!b && b.bottom > 0 && b.top < innerHeight && b.height > 0;
  }, itemId);

test('#2100 a jump that lands after you went on typing shows the card and leaves the keyboard alone', async ({ page }) => {
  const { other, need } = await cardInAThread(`late${rooms + 1}`);
  await open(page, other);
  const loads = await heldLoads(page);
  await page.locator('#next-needs').click();
  await expect.poll(loads.asked, { message: 'the card’s room is asked for, and held' }).toBeGreaterThan(0);
  // The page still shows the room you were in: you go on writing there.
  const input = page.locator('#composer-input');
  await input.click();
  await input.pressSequentially('still writing');
  loads.letGo();
  await expect.poll(() => onScreen(page, need.itemId), { message: 'the card on screen', timeout: 15_000 }).toBe(true);
  const card = page.locator(`[data-key="${need.itemId}"]`);
  await expect(card, 'outlined, so you see where it is').toHaveClass(/arrived/);
  expect(await card.evaluate((n) => n.contains(document.activeElement)), 'the keyboard isn’t in the card').toBe(false);
  // The next keys answer nothing.
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await synced(page, app);
  expect(app.store.items(need.threadId).find((it) => it.id === need.itemId)?.answered ?? false, 'the card is still open').toBe(false);
});

test('#2100 a jump that waits on a load runs no frame loop, however often it’s pressed, and ends when you go elsewhere', async ({ page }) => {
  // Each frame callback the jump’s own modules ask for, counted in the page from before it loads.
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.jumpFrames = 0;
    const raf = requestAnimationFrame;
    window.requestAnimationFrame = (fn) => {
      if (/needs-nav\.mjs|open-threads\.mjs/.test(new Error().stack ?? '')) w.jumpFrames++;
      return raf(fn);
    };
  });
  const { other, need } = await cardInAThread(`loop${rooms + 1}`);
  const third = app.rt.createThread({ projectId: 'pr_far', title: 'A third room', personaIds: [] });
  await written();
  await open(page, other);
  const loads = await heldLoads(page);
  /** How many of the jump’s frame callbacks were asked for over the next 30 frames. */
  const framesIn30 = () =>
    page.evaluate(async () => {
      const w = /** @type {any} */ (window);
      const before = w.jumpFrames;
      // The test’s own frames aren’t counted: the count is of calls made from the jump’s modules.
      for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
      return w.jumpFrames - before;
    });
  await page.locator('#next-needs').click();
  await expect.poll(loads.asked).toBeGreaterThan(0);
  expect(await framesIn30(), 'frames asked for while one jump waits on its load').toBe(0);
  for (let i = 0; i < 5; i++) await page.locator('#next-needs').click();
  expect(await framesIn30(), 'and after five more presses').toBe(0);
  // Elsewhere, then the load arrives: nothing lands, nothing is said, and nothing goes on running.
  await page.evaluate((id) => (location.hash = `#/t/${id}`), third.id);
  loads.letGo();
  await synced(page, app);
  await expect(page.locator('#composer-input')).toBeVisible();
  expect(await framesIn30(), 'frames asked for once you’re elsewhere').toBe(0);
  expect(await onScreen(page, need.itemId), 'the card isn’t brought up').toBe(false);
  await expect(notHere(page)).toHaveCount(0);
  expect(new URL(page.url()).hash, 'you stay where you went').toBe(`#/t/${third.id}`);
});
