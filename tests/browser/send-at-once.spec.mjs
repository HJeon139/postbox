// A press shows on the page at once, and is one request (#2102). The composer cleared only after the server’s answer,
// so with a slow answer nothing showed, the person pressed Enter again, and the message posted twice. Here the server’s
// answer is held behind a latch, never a timer: the message must leave the composer and show as being sent in the
// frame of the press, a second Enter must send nothing more, a refusal must put the message back, and another message
// can go while the first waits. The same holds for a `!` command, which ran twice the same way.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { held } from './held-route.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('send-at-once');
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    folderFor: async () => app.root,
    async deliver(_session, _message, ctx) {
      ctx.text('Done.');
    },
  });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

let count = 0;
/** A conversation with one agent, and the page on it. */
async function room(page) {
  const n = ++count;
  const persona = app.rt.createPersona({ handle: `sender-${n}`, backend: 'claude-code' });
  const thread = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: `Send ${n}`, personaIds: [persona.id] });
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  return thread;
}

/** What the composer shows on the first frame after each Enter: recorded in the page, so no round trip is in it. */
const recordFrames = (page) =>
  page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.afterEnter = [];
    addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Enter') return;
        requestAnimationFrame(() =>
          w.afterEnter.push({
            draft: /** @type {HTMLTextAreaElement} */ (document.querySelector('#composer-input')).value,
            rows: [...document.querySelectorAll('.composer .queued')].map((r) => r.textContent),
          }),
        );
      },
      true,
    );
  });
const framesAfterEnter = async (page) => {
  await page.waitForFunction(() => /** @type {any} */ (window).afterEnter.length > 0, null, { polling: 'raf' });
  return page.evaluate(() => /** @type {any} */ (window).afterEnter);
};
const mine = (threadId) =>
  app.store
    .items(threadId)
    .filter((it) => it.kind === 'user')
    .map((it) => it.text);

test('#2102 Enter shows the message as sending in the frame of the press, and a second Enter sends nothing more', async ({ page }) => {
  const t = await room(page);
  const post = await held(page, '**/api/threads/*/messages');
  await recordFrames(page);
  const input = page.locator('#composer-input');
  await input.fill('a message sent once');
  await input.press('Enter');
  await expect.poll(post.seen, { message: 'the send reached the server’s door' }).toBe(1);
  const [first] = await framesAfterEnter(page);
  expect(first.draft, 'the composer is empty on the next frame').toBe('');
  expect(first.rows.join('|'), 'and the message shows as being sent').toMatch(/Sending.*a message sent once/);
  // Pressed again while the answer is held, by key and by the button: there is nothing left to send.
  await input.press('Enter');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  expect(post.seen(), 'no second request').toBe(1);
  post.letGo();
  await synced(page, app);
  await expect(page.locator('#main .item').filter({ hasText: 'a message sent once' }), 'the message, once').toHaveCount(1);
  await expect(page.locator('.composer .queued'), 'the sending row gives way to the message').toHaveCount(0);
  expect(mine(t.id)).toEqual(['a message sent once']);
});

test('#2102 another message goes while the first waits, and each posts once', async ({ page }) => {
  const t = await room(page);
  const post = await held(page, '**/api/threads/*/messages');
  const input = page.locator('#composer-input');
  await input.fill('the first, held');
  await input.press('Enter');
  await expect(input, 'the composer is free at once').toHaveValue('');
  await input.fill('the second, typed meanwhile');
  await input.press('Enter');
  await expect(page.locator('.composer .queued'), 'both show as being sent').toHaveCount(2);
  // One after another for a conversation (app/js/send-chain.mjs): the second goes once the first is answered.
  expect(post.seen(), 'the second waits its turn').toBe(1);
  post.letGo();
  await expect.poll(() => mine(t.id), { message: 'each posted once, in the order sent' }).toEqual(['the first, held', 'the second, typed meanwhile']);
  expect(post.seen()).toBe(2);
});

test('#2102 a send the server refuses comes back to the composer, ahead of what was typed since, and says why', async ({ page }) => {
  const t = await room(page);
  const post = await held(page, '**/api/threads/*/messages', { status: 409, body: { error: 'No agent is in this thread. @-mention one to bring it in.' } });
  // The browser logs the refusal itself.
  allowPageError(page, /409|Failed to load resource/);
  const input = page.locator('#composer-input');
  await input.fill('a message the server refuses');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await input.fill('typed since');
  await expect.poll(post.seen).toBe(1);
  post.letGo();
  await expect(page.locator('.toast').filter({ hasText: 'Your message didn’t send' }), 'what happened, and what to do').toContainText('@-mention one');
  await expect(input, 'the refused message is back, with what was typed since after it').toHaveValue('a message the server refuses\ntyped since');
  // Once: the composer took it, so it isn’t written to the kept draft a second time.
  expect(await page.evaluate((id) => localStorage.getItem(`pb-draft-${id}`), t.id), 'the kept draft').toBe('a message the server refuses\ntyped since');
  await expect(page.locator('.composer .queued')).toHaveCount(0);
  expect(mine(t.id)).toEqual([]);
});

test('#2102 a ! command leaves the composer at once and runs once, however often Enter is pressed', async ({ page }) => {
  await room(page);
  const post = await held(page, '**/api/threads/*/shell', { status: 201, body: { ok: true } });
  await recordFrames(page);
  const input = page.locator('#composer-input');
  await input.fill('!echo once');
  await input.press('Enter');
  await expect.poll(post.seen).toBe(1);
  const [first] = await framesAfterEnter(page);
  expect(first.draft, 'the composer is empty on the next frame').toBe('');
  expect(first.rows.join('|'), 'and the command shows as being sent').toMatch(/Sending.*!echo once/);
  await input.press('Enter');
  expect(post.seen(), 'no second request').toBe(1);
  post.letGo();
  await expect(page.locator('.composer .queued')).toHaveCount(0);
});

test('#2102 the message shows from the press on, as its row and then as itself, with no frame that shows neither', async ({ page }) => {
  await room(page);
  // Sampled each frame in the page, from Enter until the message is in the transcript: with the server’s events late
  // (POSTBOX_STREAM_LAG), the answer comes well before the message, and the row has to last until it does.
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.neither = 0;
    w.arrived = false;
    addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Enter') return;
        const look = () => {
          const said = (/** @type {string} */ sel) => [...document.querySelectorAll(sel)].some((n) => n.textContent?.includes('never out of sight'));
          w.arrived = said('#main .item');
          if (!w.arrived && !said('.composer .queued')) w.neither++;
          if (!w.arrived) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      },
      true,
    );
  });
  const input = page.locator('#composer-input');
  await input.fill('never out of sight');
  await input.press('Enter');
  await page.waitForFunction(() => /** @type {any} */ (window).arrived, null, { polling: 'raf' });
  expect(await page.evaluate(() => /** @type {any} */ (window).neither), 'frames with neither the row nor the message').toBe(0);
});

test('#2102 a send refused after you left the conversation is in its draft when you come back', async ({ page }) => {
  const t = await room(page);
  const post = await held(page, '**/api/threads/*/messages', { status: 409, body: { error: 'No agent is in this thread. @-mention one to bring it in.' } });
  allowPageError(page, /409|Failed to load resource/);
  const input = page.locator('#composer-input');
  await input.fill('refused while away');
  await input.press('Enter');
  await expect.poll(post.seen).toBe(1);
  const other = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: 'Elsewhere', personaIds: [] });
  await synced(page, app);
  await page.goto(`${app.origin}/#/t/${other.id}`);
  await expect(page.locator('#composer-input')).toHaveValue('');
  post.letGo();
  await expect(page.locator('.toast').filter({ hasText: 'Your message didn’t send' })).toBeVisible();
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await expect(page.locator('#composer-input'), 'the refused message, back in its conversation’s draft').toHaveValue('refused while away');
});

test('#2102 a ! command the server refuses comes back to the composer', async ({ page }) => {
  await room(page);
  const post = await held(page, '**/api/threads/*/shell', { status: 409, body: { error: 'This conversation has no folder to run commands in.' } });
  allowPageError(page, /409|Failed to load resource/);
  const input = page.locator('#composer-input');
  await input.fill('!echo refused');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect.poll(post.seen).toBe(1);
  post.letGo();
  await expect(page.locator('.toast').filter({ hasText: 'The command didn’t run' })).toBeVisible();
  await expect(input, 'the line is back').toHaveValue('!echo refused');
});

test('#2102 the sending row goes at the answer when the page will never draw the message: its room isn’t open, or the view is far up', async ({ page }) => {
  const t = await room(page);
  // A conversation the page has never opened: nothing of it reaches this page’s stream.
  const elsewhere = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: 'Never opened', personaIds: [] });
  app.rt.ensureSession(elsewhere.id, arrange.sessionsIn(app.rt, t.id)[0].personaId, {});
  await synced(page, app);
  const rows = () => page.evaluate(async () => (await import('/app/js/outbox.mjs')).sending.length);
  await page.evaluate(async (id) => void (await import('/app/js/outbox.mjs')).sendMessage(id, 'to a room that isn’t open'), elsewhere.id);
  await expect.poll(() => mine(elsewhere.id)).toEqual(['to a room that isn’t open']);
  await expect.poll(rows, { message: 'no row waits for a message this page won’t be sent', timeout: 3000 }).toBe(0);
  // And a long room read from its start: the message is added past the range the page holds.
  for (let i = 0; i < 450; i++) app.store.emit('item.add', { threadId: t.id, item: { id: `it_far_${i}`, at: Date.now(), kind: 'user', text: `Line ${i}` } });
  await page.reload();
  await synced(page, app);
  const input = page.locator('#composer-input');
  await expect(page.locator('#main > .item').last()).toBeVisible();
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  await page.keyboard.press('Home');
  await expect(page.locator('#main > [data-key="it_far_0"]'), 'the room’s first items').toBeVisible();
  await input.fill('sent from far up');
  await input.press('Enter');
  await expect.poll(() => mine(t.id).at(-1)).toBe('sent from far up');
  await expect(page.locator('.composer .queued'), 'the row goes, though the message is past what the page holds').toHaveCount(0, { timeout: 3000 });
});
