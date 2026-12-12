// A send whose POST keeps failing while the page’s stream stays open was tried again a few times (#1126), and then
// waited for a reconnect that an open stream never brings, saying “Waiting for the connection” all along. Now its row
// says it’s being tried again; past the quick tries, it’s tried every 30 s on its own, with a line saying Postbox
// hasn’t confirmed it, and Send now. Offline, it still waits for the connection.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { QUICK, runTries, SLOW } from './outbox-tries.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** Each held session’s release, once its turn has reached the adapter. */
const releases = new Map();
const holds = new Set();

test.beforeAll(async () => {
  app = await startPostbox('outbox-gave-up');
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    folderFor: async () => app.root,
    async deliver(session, _message, ctx) {
      if (holds.delete(session.id)) {
        await new Promise((resolve) => {
          releases.set(session.id, resolve);
          ctx.signal.addEventListener('abort', resolve, { once: true });
        });
      }
      ctx.text('Done.');
    },
  });
});
test.afterAll(async () => {
  for (const release of releases.values()) release();
  await app?.stop();
});
failOnPageErrors(test);

let count = 0;
/** A conversation with one agent, busy in a turn held open, and the page on it. */
async function busyAgent(page) {
  const n = ++count;
  const persona = app.rt.createPersona({ handle: `worker-${n}`, backend: 'claude-code' });
  const thread = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: `Gave up ${n}`, personaIds: [persona.id] });
  const [worker] = arrange.sessionsIn(app.rt, thread.id);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  holds.add(worker.id);
  app.rt.sendMessage(thread.id, { text: `@${worker.handle} start the long work` });
  await expect.poll(() => releases.has(worker.id)).toBe(true);
  return { thread, worker };
}

const row = (page, text) => page.locator('.composer .queued').filter({ hasText: text });
const POSTS = '**/api/threads/*/messages';

test('a send that keeps failing with the stream open is tried every 30 s on its own, says so, and offers Send now', async ({ page }) => {
  await page.clock.install();
  const { thread, worker } = await busyAgent(page);
  let posts = 0;
  await page.route(POSTS, (route) => {
    posts++;
    return route.abort('connectionreset');
  });
  allowPageError(page, /ERR_CONNECTION_RESET|NetworkError|Failed to load resource/, { times: 50 });
  await page.locator('#composer-input').fill(`@${worker.handle} never gets through`);
  await page.locator('#composer-input').press('Enter');
  await expect(row(page, 'never gets through'), 'while it’s tried again').toContainText('Trying again');
  await expect(page.locator('.composer'), 'the connection is open').not.toContainText('Waiting for the connection');

  // Past the quick tries (1, 2, 4 and 8 s): a line says what the page saw, and it goes on trying on its own.
  const tried = row(page, 'never gets through');
  await runTries(page, tried, () => posts, { from: 1, waits: QUICK });
  const slow = page.locator('.composer .outbox-slow');
  await expect(slow).toContainText('didn’t confirm');
  await runTries(page, tried, () => posts, { from: 5, waits: [SLOW] });
  await expect(page.locator('.composer'), 'still not the connection').not.toContainText('Waiting for the connection');

  // Send now doesn’t wait for the next try.
  await slow.getByRole('button', { name: 'Send now' }).click();
  await expect.poll(() => posts, { message: 'Send now tries at once' }).toBe(7);
  await expect(tried, 'that try has failed too').toContainText('Not sent yet');
  // And the next try is a full 30 s after it, not when the one it replaced was due, 25 s later.
  await page.clock.runFor(28_000);
  expect(posts, 'no try before its 30 s').toBe(7);

  // Once a try gets through, it goes with nothing from the person.
  await page.unroute(POSTS);
  await page.clock.runFor(30_000);
  await expect.poll(() => arrange.personWaiting(app.rt, thread.id), { message: 'the next try sends it' }).toEqual([`@${worker.handle} never gets through`]);
  await expect(row(page, 'never gets through')).toHaveCount(0);
  await expect(slow).toHaveCount(0);
  releases.get(worker.id)?.();
});

/**
 * A message past its quick tries, with its first 30 s try held on its way: the 6th POST, which `answer` fails or lets
 * through. POSTs after it fail while `failing` says so. The line with Send now stays meanwhile.
 */
async function heldTry(page, words, { failing = () => false } = {}) {
  await page.clock.install();
  const { thread, worker } = await busyAgent(page);
  const text = `@${worker.handle} ${words}`;
  let posts = 0;
  /** @type {((how: 'fail' | 'send') => void) | undefined} */
  let answer;
  await page.route(POSTS, async (route) => {
    posts++;
    let how = posts < 6 || failing() ? 'fail' : 'send';
    if (posts === 6) how = await new Promise((done) => (answer = done));
    return how === 'fail' ? route.abort('connectionreset') : route.continue();
  });
  allowPageError(page, /ERR_CONNECTION_RESET|ERR_INTERNET_DISCONNECTED|NetworkError|Failed to load resource/, { times: 50 });
  await page.locator('#composer-input').fill(text);
  await page.locator('#composer-input').press('Enter');
  const tried = row(page, words);
  await runTries(page, tried, () => posts, { from: 1, waits: QUICK });
  await page.clock.runFor(SLOW);
  await expect.poll(() => Boolean(answer), { message: 'the 30 s try is on its way' }).toBe(true);
  await expect(tried).toContainText('Sending');
  const button = page.locator('.composer .outbox-slow').getByRole('button', { name: 'Send now' });
  const waiting = () => arrange.personWaiting(app.rt, thread.id);
  return { text, tried, button, waiting, posts: () => posts, answer: (how) => answer?.(how), end: () => releases.get(worker.id)?.() };
}

test('Send now pressed while a try is on its way tries again at once if that one fails, not 30 s later', async ({ page }) => {
  // The line with Send now stays while the 30 s try is on its way, when the outbox itself is empty: the press found
  // nothing there to send, so it did nothing.
  const { text, tried, button, waiting, posts, answer, end } = await heldTry(page, 'pressed in flight');
  await button.click();
  expect(posts(), 'one try at a time: the press waits for the one on its way').toBe(6);
  answer('fail');
  await expect.poll(posts, { message: 'it fails, and the next goes at once' }).toBe(7);
  await expect.poll(waiting).toEqual([text]);
  await expect(tried).toHaveCount(0);
  end();
});

test('Send now pressed while a try is on its way sends nothing more if that one gets through', async ({ page }) => {
  const { text, tried, button, waiting, posts, answer, end } = await heldTry(page, 'pressed twice');
  await button.click();
  await button.click();
  answer('send');
  await expect.poll(waiting).toEqual([text]);
  await expect(tried).toHaveCount(0);
  await page.clock.runFor(60_000);
  expect(posts(), 'no POST after the one that got through').toBe(6);
  expect(waiting()).toEqual([text]);
  end();
});

test('Send now pressed before the browser goes offline waits for the connection', async ({ page }) => {
  const { text, tried, button, waiting, posts, answer, end } = await heldTry(page, 'pressed, then offline');
  await button.click();
  await page.context().setOffline(true);
  answer('fail');
  await expect(tried).toContainText('Waiting for the connection');
  await page.clock.runFor(60_000);
  expect(posts(), 'no try while offline').toBe(6);
  await page.context().setOffline(false);
  await page.evaluate(async () => (await import('/app/js/client.mjs')).connect());
  await expect.poll(waiting).toEqual([text]);
  await expect(tried).toHaveCount(0);
  expect(posts(), 'one try on the fresh connection').toBe(7);
  end();
});

test('Send now keeps the keyboard’s focus as its line redraws, and gives it to the composer when the line goes', async ({ page }) => {
  let failing = true;
  const { text, tried, button, waiting, posts, answer, end } = await heldTry(page, 'pressed by keyboard', { failing: () => failing });
  // By Tab from the line’s neighbor in real use; focus() after a key counts as the keyboard’s too.
  await button.focus();
  await page.keyboard.press('Enter');
  answer('fail');
  await expect.poll(posts).toBe(7);
  await expect(tried, 'that try has failed too, and the line was drawn again').toContainText('Not sent yet');
  await expect(button).toBeFocused();
  failing = false;
  await page.keyboard.press('Enter');
  await expect.poll(waiting).toEqual([text]);
  await expect(button).toHaveCount(0);
  await expect(page.locator('#composer-input')).toBeFocused();
  end();
});

test('offline, a failed send still waits for the connection, with no Send now', async ({ page }) => {
  await page.clock.install();
  const { worker } = await busyAgent(page);
  allowPageError(page, /ERR_INTERNET_DISCONNECTED/, { times: 50 });
  await page.context().setOffline(true);
  await page.locator('#composer-input').fill(`@${worker.handle} written offline`);
  await page.locator('#composer-input').press('Enter');
  await expect(row(page, 'written offline')).toContainText('Waiting for the connection');
  await page.clock.runFor(60_000);
  await expect(row(page, 'written offline')).toContainText('Waiting for the connection');
  await expect(page.locator('.composer .outbox-slow')).toHaveCount(0);
  await page.context().setOffline(false);
  releases.get(worker.id)?.();
});

test('a reconnect during the slow tries starts the quick tries again', async ({ page }) => {
  // critic’s P3 on #1195: the try count carried over a reconnect, so a send that failed on the fresh connection waited
  // 30 s, though a fresh connection is when a quick try is most likely to work.
  await page.clock.install();
  const { worker } = await busyAgent(page);
  let posts = 0;
  await page.route(POSTS, (route) => {
    posts++;
    return route.abort('connectionreset');
  });
  allowPageError(page, /ERR_CONNECTION_RESET|NetworkError|Failed to load resource/, { times: 50 });
  await page.locator('#composer-input').fill(`@${worker.handle} across a reconnect`);
  await page.locator('#composer-input').press('Enter');
  await runTries(page, row(page, 'across a reconnect'), () => posts, { from: 1, waits: QUICK });
  await expect(page.locator('.composer .outbox-slow'), 'past the quick tries').toBeVisible();

  // The stream drops and comes back: the reconnect sends the outbox, and that fails too.
  await page.evaluate(async () => {
    const m = await import('/app/js/client.mjs');
    m.client.connection = 'reconnecting';
    m.client.emit({ type: 'connection' });
    m.connect();
  });
  await expect.poll(() => posts, { message: 'the reconnect sends it' }).toBe(6);
  await expect(row(page, 'across a reconnect'), 'quick tries again').toContainText('Trying again');
  await page.clock.runFor(1_500);
  await expect.poll(() => posts, { message: 'the next try 1 s on, not 30 s' }).toBe(7);
  await page.unroute(POSTS);
  releases.get(worker.id)?.();
});
