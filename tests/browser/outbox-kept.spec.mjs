// A message on its way to the server was kept nowhere but in the page: closing it, or its crash, in the middle of a send
// lost the person’s words. Each is now kept in the browser from the press until the server answers (outbox-store.mjs),
// and the next page sends it. Two pages open at once never both send one.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('outbox-kept');
  arrange.withAdapter(app.rt, { name: 'claude-code', folderFor: async () => app.root, deliver: async (_se, _m, ctx) => ctx.text('Done.') });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const POSTS = '**/api/threads/*/messages';
let count = 0;
/** A conversation of its own, what the person said in it as the server has it, and how many tries each page made. */
function room() {
  const n = ++count;
  const persona = app.rt.createPersona({ handle: `keeper-${n}`, backend: 'claude-code' });
  const thread = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: `Kept ${n}`, personaIds: [persona.id] });
  const said = () =>
    app.store
      .items(thread.id)
      .filter((i) => i.kind === 'user')
      .map((i) => i.text);
  /** Opens the conversation, with its POSTs counted and handled by `handle`. */
  const open = async (page, handle = (route) => route.continue()) => {
    const tries = [];
    await page.route(POSTS, (route) => {
      tries.push(route.request().postDataJSON().text);
      return handle(route, tries.length);
    });
    await page.goto(`${app.origin}/#/t/${thread.id}`);
    await synced(page, app);
    return tries;
  };
  return { thread, said, open };
}
const send = async (page, text) => {
  await page.locator('#composer-input').fill(text);
  await page.locator('#composer-input').press('Enter');
};
const stored = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('pb-outbox')).length);
/** A POST that is never answered, as a server that has stopped answering leaves it. */
const never = () => new Promise(() => {});

test('messages sent as the page closes are sent by the next page, in order, once', async ({ page, context }) => {
  const { said, open } = room();
  const tries = await open(page, never);
  await send(page, 'the first, mid-send');
  await send(page, 'the second, behind it');
  await expect.poll(() => tries.length, { message: 'a try is on its way' }).toBeGreaterThan(0);
  await page.close();
  expect(said(), 'the server has neither').toEqual([]);

  const next = await context.newPage();
  const again = await open(next);
  await expect.poll(said).toEqual(['the first, mid-send', 'the second, behind it']);
  await expect(next.locator('.composer .queued')).toHaveCount(0);
  await expect.poll(() => stored(next), { message: 'answered, neither is kept' }).toBe(0);
  expect(again).toEqual(['the first, mid-send', 'the second, behind it']);
});

test('a message the server took as the page closed is stored once', async ({ page, context }) => {
  const { said, open } = room();
  await open(page, async (route) => {
    await route.fetch();
    await never();
  });
  await send(page, 'taken, never answered');
  await expect.poll(said).toEqual(['taken, never answered']);
  await page.close();

  const next = await context.newPage();
  const again = await open(next);
  await expect.poll(() => again.length, { message: 'the next page sends it again' }).toBe(1);
  await expect.poll(() => stored(next)).toBe(0);
  expect(said(), 'one copy').toEqual(['taken, never answered']);
});

test('with two pages open, one sends a message, and the other takes it over only once the first closes', async ({ page, context }) => {
  const { said, open } = room();
  const tries = await open(page, never);
  const other = await context.newPage();
  const others = await open(other);
  await send(page, 'from the first page');
  await expect.poll(() => tries.length).toBe(1);
  // One opened during the send finds the message kept, and leaves it too.
  const third = await context.newPage();
  const thirds = await open(third);
  // Each has asked for the sending page’s lock by now, and waits behind it.
  const waiting = () => third.evaluate(async () => (await navigator.locks.query()).pending?.length);
  await expect.poll(waiting).toBe(2);
  expect([...others, ...thirds], 'neither sends it').toEqual([]);
  for (const p of [other, third]) await expect(p.locator('.composer .queued')).toHaveCount(0);

  await page.close();
  await expect.poll(said, { message: 'one of them sends it' }).toEqual(['from the first page']);
  await expect.poll(() => stored(other)).toBe(0);
  expect(await waiting(), 'the other still waits, behind the one that took it').toBe(1);
  expect([...others, ...thirds], 'only one of them').toEqual(['from the first page']);
});

test('a page’s answered message leaves another page’s unsent one kept', async ({ page, context }) => {
  const { said, open } = room();
  const tries = await open(page, never);
  const other = await context.newPage();
  await open(other);
  await send(page, 'still on its way');
  await expect.poll(() => tries.length).toBe(1);
  await send(other, 'answered at once');
  await expect.poll(said).toEqual(['answered at once']);
  await expect.poll(() => stored(other), { message: 'the one still unanswered' }).toBe(1);
});

test('a message the server refuses goes back to the draft, and isn’t sent again by the next page', async ({ page, context }) => {
  const { said, open } = room();
  allowPageError(page, /409|Failed to load resource/);
  await open(page, (route) => route.fulfill({ status: 409, json: { error: 'Not now.' } }));
  await send(page, 'refused');
  await expect(page.locator('#composer-input')).toHaveValue('refused');
  expect(await stored(page)).toBe(0);
  await page.close();
  const next = await context.newPage();
  const again = await open(next);
  await expect(next.locator('#composer-input')).toHaveValue('refused');
  expect(again).toEqual([]);
  expect(said()).toEqual([]);
});

test('a message an earlier version kept, in its one list, is sent', async ({ page }) => {
  const { thread, said, open } = room();
  await page.addInitScript(
    ([threadId]) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('pb-outbox', JSON.stringify([{ threadId, text: 'written offline before', attachments: [], clientId: 'old-1' }]));
    },
    [thread.id],
  );
  await open(page);
  await expect.poll(said).toEqual(['written offline before']);
  await expect.poll(() => stored(page)).toBe(0);
});
