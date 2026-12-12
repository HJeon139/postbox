// A send whose POST fails while the page’s stream stays open, as Firefox’s does when it reuses a keep-alive
// connection the server has already closed, goes into the outbox (#1126). The outbox was sent only when the connection
// came back, which an open stream never does, so the message waited unseen: not on the server, not in the agent’s
// queue badge, with the composer saying it waited for a connection that was open. It is now sent again shortly.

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
  app = await startPostbox('outbox-retry');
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
  const thread = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: `Outbox ${n}`, personaIds: [persona.id] });
  const [worker] = arrange.sessionsIn(app.rt, thread.id);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  holds.add(worker.id);
  app.rt.sendMessage(thread.id, { text: `@${worker.handle} start the long work` });
  await expect.poll(() => releases.has(worker.id)).toBe(true);
  return { thread, worker };
}

/** The page’s first message POST fails as a dropped connection would; the stream and every later POST go through. */
async function failFirstPost(page) {
  let tried = 0;
  await page.route('**/api/threads/*/messages', (route) => (tried++ ? route.continue() : route.abort('connectionreset')));
  allowPageError(page, /ERR_CONNECTION_RESET|NetworkError|Failed to load resource/);
  return () => tried;
}

test('#1126 a send whose POST fails while the stream is open is sent again, and the busy agent’s badge counts it', async ({ page }) => {
  const { thread, worker } = await busyAgent(page);
  const tried = await failFirstPost(page);
  await page.locator('#composer-input').fill(`@${worker.handle} sent while one POST fails`);
  await page.locator('#composer-input').press('Enter');
  await expect.poll(tried, { message: 'the first POST failed' }).toBeGreaterThan(0);
  expect(await page.evaluate(async () => (await import('/app/js/client.mjs')).client.connection), 'the stream stays open').toBe('open');
  await expect
    .poll(() => arrange.personWaiting(app.rt, thread.id), { message: 'the message reaches the agent’s queue', timeout: 15000 })
    .toEqual([`@${worker.handle} sent while one POST fails`]);
  const badge = page
    .locator('.agent-row')
    .filter({ hasText: worker.handle })
    .getByRole('button', { name: /queued for/ });
  await expect(badge).toHaveAccessibleName(`1 message queued for ${worker.handle}`);
  await expect(page.locator('.composer .queued'), 'no row waits for a connection that is open').toHaveCount(0);
  releases.get(worker.id)?.();
});

test('#1126 offline, a failed send still waits for the connection, and isn’t sent again meanwhile', async ({ page }) => {
  // The page’s own timers run on a clock the test moves, so a retry it would make while offline has time to fire.
  await page.clock.install();
  const { thread, worker } = await busyAgent(page);
  let posts = 0;
  page.on('request', (r) => r.url().includes('/messages') && r.method() === 'POST' && posts++);
  allowPageError(page, /ERR_INTERNET_DISCONNECTED/, { times: 50 });
  await page.context().setOffline(true);
  await page.locator('#composer-input').fill(`@${worker.handle} written offline`);
  await page.locator('#composer-input').press('Enter');
  await expect(page.locator('.composer .queued').filter({ hasText: 'written offline' })).toBeVisible();
  const first = posts;
  // Headless Chromium keeps the stream open through setOffline (queue-view.spec.mjs), so only the browser’s own
  // offline flag says not to try again. Past every retry’s delay, no POST has gone again.
  await page.clock.runFor(30_000);
  expect(posts, 'no retry while the browser says it’s offline').toBe(first);
  await page.context().setOffline(false);
  await page.evaluate(async () => (await import('/app/js/client.mjs')).connect());
  await synced(page, app);
  await expect.poll(() => arrange.personWaiting(app.rt, thread.id).length).toBe(1);
  releases.get(worker.id)?.();
});

test('#1126 a send that keeps failing while the stream is open is tried quickly a few times, then every 30 s, no faster', async ({ page }) => {
  await page.clock.install();
  const { worker } = await busyAgent(page);
  let posts = 0;
  await page.route('**/api/threads/*/messages', (route) => {
    posts++;
    return route.abort('connectionreset');
  });
  allowPageError(page, /ERR_CONNECTION_RESET|NetworkError|Failed to load resource/, { times: 50 });
  await page.locator('#composer-input').fill(`@${worker.handle} never gets through`);
  await page.locator('#composer-input').press('Enter');
  const tried = page.locator('.composer .queued').filter({ hasText: 'never gets through' });
  await expect(tried).toBeVisible();
  // The first try and four quick ones by 15 s, then one every 30 s: at 45, 75 and 105 s.
  await runTries(page, tried, () => posts, { from: 1, waits: [...QUICK, SLOW, SLOW, SLOW] });
  await page.clock.runFor(20_000);
  expect(posts, 'no try before its 30 s').toBe(8);
  await expect(tried).toBeVisible();
  await page.unroute('**/api/threads/*/messages');
  releases.get(worker.id)?.();
});

test('#1138 a send the server took but whose response was lost is sent again, and stored once', async ({ page }) => {
  const { thread, worker } = await busyAgent(page);
  const text = `@${worker.handle} sent once, answered never`;
  let tried = 0;
  // The first POST reaches the server, and its response never reaches the page, as when a connection drops after the
  // request went out; the outbox sends it again.
  await page.route('**/api/threads/*/messages', async (route) => {
    if (tried++) return route.continue();
    await route.fetch();
    return route.abort('connectionreset');
  });
  allowPageError(page, /ERR_CONNECTION_RESET|NetworkError|Failed to load resource/);
  await page.locator('#composer-input').fill(text);
  await page.locator('#composer-input').press('Enter');
  await expect.poll(() => tried, { message: 'the outbox sent it again', timeout: 15000 }).toBeGreaterThan(1);
  await expect(page.locator('.composer .queued').filter({ hasText: 'answered never' }), 'the repeat was answered as sent').toHaveCount(0);
  const copies = app.store.items(thread.id).filter((i) => i.kind === 'user' && i.text === text);
  expect(copies, 'one copy on the server').toHaveLength(1);
  expect(arrange.personWaiting(app.rt, thread.id)).toEqual([text]);
  releases.get(worker.id)?.();
});
