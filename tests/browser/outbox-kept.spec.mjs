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

test('messages sent within one millisecond are sent by the next page in the order they were sent', async ({ page, context }) => {
  const { said, open } = room();
  // Ids that sort the other way round, all in one millisecond.
  await page.addInitScript(() => {
    let n = 99;
    crypto.randomUUID = () => /** @type {any} */ (`id-${n--}`);
    const now = Date.now();
    Date.now = () => now;
  });
  const tries = await open(page, never);
  const texts = ['one', 'two', 'three', 'four'];
  for (const text of texts) await send(page, text);
  await expect.poll(() => tries.length).toBeGreaterThan(0);
  await page.close();
  const next = await context.newPage();
  await open(next);
  await expect.poll(said).toEqual(texts);
});

/** Before the first page loads, leaves `list` as an earlier version kept it, and fills the rest of the storage if `full`. */
async function earlier(context, list, { full = false } = {}) {
  const page = await context.newPage();
  await page.route(`${app.origin}/seed`, (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto(`${app.origin}/seed`);
  await page.evaluate(
    ([kept, fill]) => {
      localStorage.setItem('pb-outbox', JSON.stringify(kept));
      for (let size = fill ? 1 << 22 : 0; size >= 1; size = Math.floor(size / 2))
        try {
          for (let n = 0; ; n++) localStorage.setItem(`fill-${size}-${n}`, 'x'.repeat(size));
        } catch {}
    },
    /** @type {const} */ ([list, full]),
  );
  await page.close();
}
const OLD = ['m1', 'm2', 'm3', 'm4', 'm5'];
/** Five messages whose ids don’t sort in the order they were sent. */
const oldList = (threadId) => OLD.map((text, i) => ({ threadId, text, attachments: [], clientId: `${'dbeac'[i]}-${threadId}` }));

for (const full of [false, true])
  test(`messages an earlier version kept, in its one list, are sent in order, once${full ? ', with the storage full' : ''}`, async ({ page, context }) => {
    const { thread, said, open } = room();
    await earlier(context, oldList(thread.id), { full });
    const tries = await open(page);
    await expect.poll(said).toEqual(OLD);
    await expect.poll(() => stored(page)).toBe(0);
    expect(tries).toEqual(OLD);
  });

test('a page closed partway through an earlier version’s list leaves the rest to the next, each under the same id', async ({ page, context }) => {
  const { thread, said, open } = room();
  // Kept before messages had ids, two of them alike, and with no room to store one.
  const texts = ['m1', 'again', 'again', 'm4'];
  await earlier(
    context,
    texts.map((text) => ({ threadId: thread.id, text, attachments: [] })),
    { full: true },
  );
  // The first is answered; the server takes the second, and its answer never comes.
  const tries = await open(page, async (route, n) => {
    if (n === 1) return route.continue();
    if (n === 2) await route.fetch();
    await never();
  });
  const other = await context.newPage();
  const others = await open(other);
  await expect.poll(said).toEqual(['m1', 'again']);
  await expect.poll(() => tries.length).toBe(2);
  expect(others, 'a second page leaves the list to the first').toEqual([]);
  await page.close();
  await expect.poll(said, { message: 'none lost, and none stored twice' }).toEqual(texts);
  await expect.poll(() => stored(other)).toBe(0);
  expect(others, 'the answered one isn’t sent again').toEqual(['again', 'again', 'm4']);
});
