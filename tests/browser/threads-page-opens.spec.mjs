// The Threads page opens on its newest thread. The person opens it to see what’s newest, and it lists newest first, so
// it opens at its top: from a conversation read to its end, again after scrolling it, and with more threads than fit.
// Back to it from a thread returns to where the list was. A thread that starts while it’s open joins at the top, and
// the list stays where the person scrolled it.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, PHONE, settled, startPostbox, synced } from './postbox.mjs';

/** More threads than fit a window, at either width. */
const MANY = 40;

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {{ projectId: string, room: any }} */
let seeded;
let made = 0;
test.beforeAll(async () => {
  app = await startPostbox('threads-page-opens');
  const { rt } = app;
  const projectId = Object.values(rt.store.state.projects)[0].id;
  const room = rt.createThread({ projectId, title: 'Shelf notes', personaIds: [] });
  // A conversation longer than a window, so it’s read at its end, scrolled down.
  for (let i = 1; i <= 60; i++) arrange.post(rt, room.id, { kind: 'user', text: `Note ${i} about the shelf.` });
  seeded = { projectId, room };
  for (let i = 1; i <= MANY; i++) topic(`Topic ${i}`);
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** A topic thread on the room’s first message, each started a minute after the one before. @param {string} title */
function topic(title) {
  const { projectId, room } = seeded;
  const root = app.store.items(room.id)[0];
  made += 1;
  return arrange.putThread(app.rt, {
    ...{ id: `th_opens_${made}`, projectId, title, kind: 'topic', parentId: room.id, rootItemId: root.id },
    ...{ members: [], lastSpeaker: null, hops: 0, queue: [], createdAt: Date.now() - (MANY + 5 - made) * 60_000 },
  });
}

const card = (page, title) => page.locator('.thread-card', { has: page.locator('b', { hasText: new RegExp(`^${title}$`) }) });
const threadsLink = (page) => page.locator('.rail a.row', { hasText: 'Threads' });

/**
 * Goes to the Threads page from the room: by its row in the sidebar, or by its address at a width that has no
 * sidebar, where no control leads to it.
 */
async function toThreads(page) {
  if (await threadsLink(page).isVisible()) await threadsLink(page).click();
  else await page.evaluate((hash) => void (location.hash = hash), `#/p/${seeded.projectId}/threads`);
  await expect(page.locator('main.threads-view')).toBeVisible();
  await settled(page);
}

/** Opens the room, read at its end, then the Threads page. */
async function openThreads(page) {
  await page.goto(`${app.origin}/#/t/${seeded.room.id}`);
  await synced(page, app);
  await expect(page.locator('.transcript [data-key]').last()).toBeInViewport();
  await toThreads(page);
}

/** The page shows its newest thread and its heading, and not its oldest. */
async function expectAtNewest(page, newest = `Topic ${MANY}`) {
  await expect.soft(card(page, newest), 'the newest thread is in view').toBeInViewport();
  await expect.soft(page.getByRole('heading', { name: 'Threads' }), 'under the page’s heading').toBeInViewport();
  await expect.soft(card(page, 'Topic 1'), 'the oldest is out of view').not.toBeInViewport();
}

for (const [name, use] of /** @type {const} */ ([
  ['at 1280 px', { viewport: { width: 1280, height: 800 } }],
  ['at 375 px', { viewport: { width: 375, height: 667 }, ...PHONE }],
])) {
  test.describe(name, () => {
    test.use(use);

    test('the Threads page opens on its newest thread, again after it was scrolled, and Back keeps its place', async ({ page }) => {
      await openThreads(page);
      const cards = page.locator('.thread-card b');
      await expect(cards).toHaveCount(MANY);
      expect.soft(await cards.first().textContent(), 'the newest is listed first').toBe(`Topic ${MANY}`);
      expect.soft(await cards.last().textContent(), 'and the oldest last').toBe('Topic 1');
      await expectAtNewest(page);
      // The keyboard isn’t left on a thread down the list: the first card it reaches is the newest.
      await expect.soft(page.locator('.thread-list :focus')).toHaveCount(0);

      await test.step('opened again after scrolling to its end', async () => {
        await card(page, 'Topic 1').scrollIntoViewIfNeeded();
        await expect(card(page, 'Topic 1')).toBeInViewport();
        await page.goBack();
        await expect(page.locator('.transcript')).toBeVisible();
        await toThreads(page);
        await expectAtNewest(page);
      });

      await test.step('Back from a thread returns to where the list was', async () => {
        const middle = card(page, 'Topic 20');
        await middle.scrollIntoViewIfNeeded();
        await settled(page);
        await middle.click();
        await expect(page).toHaveURL(/\/side\/th_opens_20$/);
        await expect(page.locator('.sidepanel')).toBeVisible();
        await page.goBack();
        await expect(page.locator('main.threads-view')).toBeVisible();
        await settled(page);
        await expect.soft(middle, 'the thread that was opened is in view').toBeInViewport();
        await expect.soft(card(page, `Topic ${MANY}`), 'and the list isn’t back at its top').not.toBeInViewport();
      });
    });
  });
}

test('a thread that starts while the Threads page is open joins at the top, and a scrolled list stays put', async ({ page }) => {
  await openThreads(page);
  const before = made;
  topic('Topic just started');
  await synced(page, app);
  await expect(page.locator('.thread-card b').first()).toHaveText('Topic just started');
  await expectAtNewest(page, 'Topic just started');

  // Scrolled down to the oldest, another arrives: the list doesn’t jump back, or the person would lose their place.
  await card(page, 'Topic 1').scrollIntoViewIfNeeded();
  await settled(page);
  topic('Topic after scrolling');
  await synced(page, app);
  await expect(page.locator('.thread-card b').first()).toHaveText('Topic after scrolling');
  await settled(page);
  await expect(card(page, 'Topic 1'), 'still at the oldest').toBeInViewport();
  expect(made).toBe(before + 2);
});
