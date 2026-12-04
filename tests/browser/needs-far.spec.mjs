// The top bar’s “needs you” for a card far back in a long room (#2100). Two cases failed on a seeded store, each
// ending in “That message isn’t here” about a card that exists. One: the card’s agent was at work in another thread,
// which another agent had woken it in, and the jump went to that thread. Two: the card was in a thread of another
// room, and its load was slow, so the jump gave up after its 3 s. Here the first is arranged with a held turn and the
// second with the items route behind a latch and the page’s clock moved on, never a wait. A card that doesn’t exist
// still says so.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { AFTER, asks, BEFORE, farRooms, landed, notHere } from './needs-far-fixture.mjs';
import { allowPageError } from './postbox.mjs';

const f = farRooms(test, 'needs-far');

for (const from of ['inside its room', 'another room'])
  test(`#2100 a card in the room is reached from ${from} while its agent works in a thread another agent woke it in`, async ({ page }) => {
    const handle = f.handle('away');
    const { room, other } = await f.roomWith(handle);
    f.scripts.set(handle, (ctx) => asks(ctx, handle));
    await f.fill(room.id, BEFORE, 1);
    f.app.rt.sendMessage(room.id, { text: `@${handle} where do we start?` });
    await f.idle();
    await f.fill(room.id, AFTER, 2);
    // Another agent wakes it in a topic thread: a turn that doesn’t clear its need, held open.
    const topic = f.app.rt.startTopic(room.id, f.app.store.items(room.id)[BEFORE + 500].id);
    await f.written();
    f.scripts.set(handle, async (ctx) => {
      ctx.text('Working in the thread.');
      await new Promise((go) => f.releases.push(() => go(undefined)));
    });
    arrange.deliver(f.app.rt, f.sessionOf(handle).id, { kind: 'agent', from: '@researcher', text: 'Can you look at this here?' }, { threadId: topic.threadId });
    await expect.poll(() => f.sessionOf(handle).sideTurn?.threadId, { message: 'its turn runs in the thread' }).toBe(topic.threadId);
    const need = f.sessionOf(handle).needs;
    expect(need, 'the card in the room still needs you, and names no thread').toMatchObject({ kind: 'block' });
    expect(need.threadId).toBeUndefined();
    f.onlyNeed(handle);
    await f.open(page, from === 'another room' ? other : room);
    await page.locator('#next-needs').click();
    await expect.poll(() => landed(page, need.itemId), { message: 'the card on screen, with the keyboard in it' }).toBe(true);
    await expect(notHere(page)).toHaveCount(0);
    expect(new URL(page.url()).hash, 'the room, not the thread its agent works in').toBe(`#/t/${room.id}?m=${need.itemId}`);
  });

test('#2100 a card in a thread of another room is reached however slow its load is', async ({ page }) => {
  const handle = f.handle('slow');
  const { room, other } = await f.roomWith(handle);
  f.scripts.set(handle, (ctx) => asks(ctx, handle));
  await f.fill(room.id, BEFORE, 3);
  const topic = f.app.rt.startTopic(room.id, f.app.store.items(room.id)[700].id);
  await f.written();
  await f.fill(topic.threadId, BEFORE, 4);
  f.app.rt.sendMessage(topic.threadId, { text: `@${handle} where do we start?` });
  await f.idle();
  await f.fill(topic.threadId, AFTER, 5);
  const need = f.sessionOf(handle).needs;
  expect(need).toMatchObject({ kind: 'block', threadId: topic.threadId });
  f.onlyNeed(handle);
  await page.clock.install();
  await f.open(page, other);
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
  const handle = f.handle('gone');
  const { room } = await f.roomWith(handle);
  await f.fill(room.id, BEFORE, 6);
  arrange.setSession(f.app.rt, f.sessionOf(handle).id, { needs: { kind: 'block', itemId: 'it_nosuchcard', text: 'A card that was deleted' }, state: 'needs' });
  f.onlyNeed(handle);
  await f.open(page, room);
  allowPageError(page, /404|Failed to load resource/);
  await page.locator('#next-needs').click();
  await expect(notHere(page), 'said plainly').toBeVisible();
  await expect(page.locator('#main > .item').last(), 'the room is still drawn').toBeVisible();
});

test('#2100 a message whose load fails says the load failed, not that the message is gone', async ({ page }) => {
  const { room } = await f.roomWith(f.handle('fails'));
  await f.fill(room.id, AFTER, 7);
  await f.open(page, room);
  allowPageError(page, /500|Failed to load resource/);
  await page.route('**/api/threads/*/items?around=*', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong on the server.' }) }),
  );
  // An item the page holds nowhere: the room’s middle, which only a load around it brings.
  const middle = f.app.store.items(room.id)[1000].id;
  await page.evaluate(([id, t]) => import('/app/js/needs-nav.mjs').then((m) => m.goToItem(id, t)), [middle, room.id]);
  await expect(page.locator('.toast').filter({ hasText: 'That message didn’t load' })).toBeVisible();
  await expect(notHere(page)).toHaveCount(0);
});
