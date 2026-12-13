// The page waits for what the browser or the server was to keep and didn’t: each store with a cap, a filter or an error it
// swallows (designs/architecture/page-version.md, “What was to be kept”, whose row each test names).

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { app, holdsWhile, isOld, loads, mark, open, REVIEW, refuses, serve, starts } from './page-version.mjs';
import { allowPageError, synced } from './postbox.mjs';

serve(test, 'page-version-kept');

const POSTS = '**/api/threads/*/messages';
const attach = (/** @type {import('@playwright/test').Page} */ page, /** @type {number} */ n) =>
  page
    .locator('.composer input[type=file]')
    .setInputFiles(Array.from({ length: n }, (_v, i) => ({ name: `${i}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`File ${i}`) })));
/** The composer has n files, each uploaded. */
const attached = async (/** @type {import('@playwright/test').Page} */ page, /** @type {number} */ n) => {
  await expect(page.locator('.attachments .att')).toHaveCount(n);
  await expect(page.locator('.attachments')).not.toContainText('uploading');
};
/** Leaves the conversation for another. @param {import('@playwright/test').Page} page */
async function leaves(page) {
  const p = app.rt.createPersona({ handle: `other${Date.now()}` });
  const t = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: 'Another', personaIds: [p.id] });
  await synced(page, app);
  await page.evaluate((id) => (location.hash = `#/t/${id}`), t.id);
  await expect(page.locator('#main')).toHaveAttribute('data-thread', t.id);
}
/** A draft comment on the review’s first line. @param {import('@playwright/test').Page} page @param {any} r @param {string} words */
async function drafts(page, r, words) {
  await r.block.getByRole('radio', { name: 'Lines' }).click();
  await r.block.getByRole('button', { name: 'Comment on line 1', exact: true }).click();
  await page.keyboard.insertText(words);
  await page.keyboard.press('Control+Enter');
  await expect(r.block.getByRole('button', { name: /^Delete/ })).toHaveCount(1);
}
const APP = '<main><button type="button" onclick="postbox.saveState({ n: 1 })">Count</button></main>';
/** The person presses the app’s button, then goes back to the composer. @param {import('@playwright/test').Page} page */
async function count(page) {
  const frame = page.locator('#main iframe.app-iframe');
  await expect(frame).toHaveAttribute('data-sized', '1');
  await page.frameLocator('#main iframe.app-iframe').getByRole('button').dispatchEvent('click');
  await page.locator('#composer-input').focus();
}

holdsWhile(test, {
  '21 more files than the browser keeps for one draft': {
    hold: async (page) => {
      await attach(page, 22);
      await attached(page, 22);
    },
    free: async (page) => {
      for (let n = 22; n > 20; n--) {
        await page
          .locator('.attachments')
          .getByRole('button', { name: /^Remove/ })
          .first()
          .click();
        await attached(page, n - 1);
      }
    },
  },
  '21 files the browser wouldn’t keep, in a conversation that isn’t on screen,': {
    hold: async (page) => {
      await refuses(page, 'pb-draft-files-');
      await attach(page, 2);
      await attached(page, 2);
      await leaves(page);
    },
    free: async (page, r) => {
      await page.evaluate((id) => (location.hash = `#/t/${id}`), r.t.id);
      await attached(page, 2);
      for (let n = 2; n > 0; n--)
        await page
          .locator('.attachments')
          .getByRole('button', { name: /^Remove/ })
          .first()
          .click();
      await expect(page.locator('.attachments .att')).toHaveCount(0);
    },
  },
  '23 a message waiting for the connection that the browser wouldn’t keep': {
    hold: async (page) => {
      allowPageError(page, /ERR_FAILED|ERR_CONNECTION/, { times: 99 });
      await refuses(page, 'pb-outbox-');
      await page.route(POSTS, (route) => route.abort());
      await page.locator('#composer-input').fill('Only in this page.');
      await page.keyboard.press('Enter');
      await expect(page.locator('.composer')).toContainText('Only in this page.');
    },
    free: (page) => page.unroute(POSTS),
  },
  '24 a command line with no answer yet': {
    hold: async (page) => {
      await page.route('**/shell', (route) => Object.assign(globalThis, { answer: () => route.fulfill({ status: 400, json: { error: 'No.' } }) }));
      allowPageError(page, /400/);
      await page.locator('#composer-input').fill('!ls');
      await page.keyboard.press('Enter');
      await expect(page.locator('.composer')).toContainText('!ls');
    },
    // Refused, it goes back to the composer, which keeps it.
    free: async (page) => {
      await /** @type {any} */ (globalThis).answer();
      await expect(page.locator('#composer-input')).toHaveValue('!ls');
    },
  },
  '28 a review’s draft the browser wouldn’t keep': {
    blocks: [REVIEW],
    hold: async (page, r) => {
      await refuses(page, 'pb-review-draft-');
      await drafts(page, r, 'Why?');
    },
    free: (_page, r) => r.block.getByRole('button', { name: /^Delete/ }).click(),
  },
  '28 a review’s draft that went from the browser for newer ones': {
    blocks: [REVIEW],
    hold: async (page, r) => {
      await drafts(page, r, 'Why?');
      // As KEPT_DRAFTS newer ones take it, here or in another tab.
      await page.evaluate((id) => localStorage.removeItem(`pb-review-draft-${id}`), r.item().id);
    },
    free: (_page, r) => r.block.getByRole('button', { name: /^Delete/ }).click(),
  },
  '25 a draft comment longer than a review takes, beside one it keeps,': {
    blocks: [REVIEW],
    hold: async (page, r) => {
      await r.block.getByRole('radio', { name: 'Lines' }).click();
      for (const [i, words] of ['Short.', 'Long. '.repeat(800)].entries()) {
        await r.block.getByRole('button', { name: `Comment on line ${i + 1}`, exact: true }).click();
        await page.keyboard.insertText(words);
        await page.keyboard.press('Control+Enter');
        await expect(r.block.getByRole('button', { name: /^Delete/ })).toHaveCount(i + 1);
      }
    },
    free: (_page, r) =>
      r.block
        .getByRole('button', { name: /^Delete/ })
        .last()
        .click(),
  },
  '26 a command picked for one agent': {
    hold: async (page, r) => {
      arrange.offerCommands(app.rt, r.se.id, [{ name: 'review', description: 'Review a file', argumentHint: '<file>', skill: true }]);
      await synced(page, app);
      await page.locator('#composer-input').focus();
      await page.keyboard.type('/review');
      await page.keyboard.press('Enter');
      await expect(page.locator('.composer .hint')).toHaveAttribute('data-mode', 'skill');
    },
    free: (page) => page.locator('#composer-input').fill(''),
  },
  '27 an app’s state the server refused': {
    hold: async (page, r) => {
      r.tools.show_app({ id: `saves-${r.t.id}`, title: 'Counts', code: APP, permissions: [] });
      await page.route('**/api/apps/*/state', (route) => route.fulfill({ status: 503, json: { error: 'Postbox can’t save now.' } }));
      allowPageError(page, /503/, { times: 9 });
      const refused = page.waitForResponse('**/api/apps/*/state');
      await count(page);
      await page.clock.fastForward(1_000);
      await refused;
    },
    free: async (page) => {
      await page.unroute('**/api/apps/*/state');
      const saved = page.waitForResponse('**/api/apps/*/state');
      await count(page);
      await page.clock.fastForward(1_000);
      expect((await saved).ok()).toBe(true);
    },
  },
});

test('22 in a tab that isn’t showing, a file that didn’t upload holds it while its notice is up, and no longer', async ({ page }) => {
  await open(page);
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { get: () => true }));
  await mark(page);
  allowPageError(page, /500/);
  await page.route('**/api/files*', (route) => route.fulfill({ status: 500, json: { error: 'The disk is full.' } }));
  await attach(page, 1);
  const notice = page.locator('#toasts [role="alert"]');
  await expect(notice).toContainText('Couldn’t attach 0.txt');
  starts();
  await synced(page, app);
  await page.clock.fastForward(4_000);
  await page.evaluate(() => fetch('/favicon.svg').then((r) => r.text()));
  expect(await isOld(page)).toBe(true);
  await expect(notice).toHaveCount(1);
  await loads(page, 'once it’s gone');
});
