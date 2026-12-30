// What the page waits for before it loads itself again: anything of the person’s a load would lose
// (designs/architecture/page-version.md, whose row each test names).

import { expect, test } from '@playwright/test';
import { clickApp } from './app-pointer.mjs';
import { app, CHOICE, FORM, holdsWhile, loads, mark, open, REVIEW, refuses, serve, showsApp, starts, stays } from './page-version.mjs';
import { synced } from './postbox.mjs';

serve(test, 'page-version-holds');

/** @type {Record<string, import('./page-version.mjs').Hold>} */
const HOLDS = {
  '5 a composer’s words the browser wouldn’t keep': {
    hold: async (page) => {
      await refuses(page, 'pb-draft-');
      await page.locator('#composer-input').fill('Nowhere but here.');
    },
    free: (page) => page.locator('#composer-input').fill(''),
  },
  '6 words in an open comment box': {
    blocks: [REVIEW],
    hold: async (page, r) => {
      await r.block.getByRole('radio', { name: 'Lines' }).click();
      await r.block.getByRole('button', { name: 'Comment on line 1', exact: true }).click();
      await page.keyboard.type('Why?');
    },
    free: (page) => page.keyboard.press('Control+Enter'), // a draft comment, which is kept
  },
  '6 words set aside for another comment box': {
    blocks: [REVIEW],
    hold: async (page, r) => {
      await r.block.getByRole('radio', { name: 'Lines' }).click();
      await r.block.getByRole('button', { name: 'Comment on line 1', exact: true }).click();
      await page.keyboard.type('Why?');
      await r.block.getByRole('button', { name: 'Comment on line 2', exact: true }).click();
    },
    free: async (page, r) => {
      await r.block.getByRole('button', { name: 'Comment on line 1', exact: true }).click();
      await page.keyboard.press('Control+Enter');
    },
  },
  '29 an older revision open in a review': {
    blocks: [REVIEW],
    hold: async (page, r) => {
      await r.tools.update_block({ block: { version: 1, fallback: 'A block', ...REVIEW, content: 'One.\nTwo, revised.\nThree.' } });
      await synced(page, app);
      await r.block.locator('.rv-revision').click();
      await page
        .getByRole('menu', { name: 'Revisions' })
        .getByRole('menuitem', { name: /^Revision 1\b/ })
        .click();
      await expect(r.block.getByRole('button', { name: 'Back to revision 2', exact: true })).toBeVisible();
    },
    free: (_page, r) => r.block.getByRole('button', { name: 'Back to revision 2', exact: true }).click(),
  },
  '29 a comment thread open in a review': {
    blocks: [REVIEW],
    hold: async (page, r) => {
      await r.block.getByRole('radio', { name: 'Lines' }).click();
      await r.block.getByRole('button', { name: 'Comment on line 1', exact: true }).click();
      await page.keyboard.type('Why?');
      await page.keyboard.press('Control+Enter');
      await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
      // What they just sent is open.
      await expect(r.block.locator('.rv-one')).toHaveAttribute('aria-expanded', 'true');
    },
    free: (_page, r) => r.block.locator('.rv-one').click(),
  },
  '29 text selected in a review': {
    blocks: [REVIEW],
    hold: (_page, r) => r.block.locator('.rv-preview p').first().selectText(),
    free: (page) => page.evaluate(() => getSelection()?.removeAllRanges()),
  },
  '29 a comment box open in a review, with nothing in it yet': {
    blocks: [REVIEW],
    hold: async (_page, r) => {
      await r.block.getByRole('radio', { name: 'Lines' }).click();
      await r.block.getByRole('button', { name: 'Comment on line 1', exact: true }).click();
    },
    free: (page) => page.keyboard.press('Escape'),
  },
  '6 a draft comment’s edit': {
    blocks: [REVIEW],
    hold: async (page, r) => {
      await r.block.getByRole('radio', { name: 'Lines' }).click();
      await r.block.getByRole('button', { name: 'Comment on line 1', exact: true }).click();
      await page.keyboard.type('Why?');
      await page.keyboard.press('Control+Enter');
      await r.block.getByRole('button', { name: /^Edit/ }).first().click();
      await page.keyboard.type(' And how?');
    },
    free: (page) => page.keyboard.press('Control+Enter'),
  },
  '6 a correction’s box': {
    blocks: [REVIEW],
    hold: async (page, r) => {
      await r.block.getByRole('radio', { name: 'Lines' }).click();
      await r.block.getByRole('button', { name: 'Comment on line 1', exact: true }).click();
      await page.keyboard.type('Why?');
      await page.keyboard.press('Control+Enter');
      await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
      await r.block.getByRole('button', { name: /^Edit your sent comment/ }).click();
    },
    // Its thread stays open, which holds the page too (row 29).
    free: async (_page, r) => {
      await r.block.getByRole('button', { name: 'Cancel', exact: true }).click();
      await r.block.locator('.rv-one').click();
    },
  },
  '6 a verdict chosen with no comment': {
    blocks: [REVIEW],
    hold: (_page, r) => r.block.getByRole('radio', { name: /^Approve/ }).click(),
    free: (_page, r) => r.block.getByRole('radio', { name: /^Comment/ }).click(),
  },
  '7 a choice picked and not sent': {
    blocks: [CHOICE],
    hold: (_page, r) => r.block.getByRole('radio', { name: 'Option A' }).click(),
    // Answered in another tab.
    free: (_page, r) => Promise.resolve(app.rt.act(r.t.id, r.item().id, 'choose', { selected: ['B'] })),
  },
  '7 a form filled and not sent': {
    blocks: [FORM],
    hold: (page) => page.getByLabel('Your name').fill('Robin'),
    free: (page) => page.getByLabel('Your name').fill('Sam'), // as it started
  },
  '8 words in a field of the page’s own': {
    hold: async (page) => {
      await page.evaluate(() => {
        const field = Object.assign(document.createElement('input'), { id: 'some-field', value: 'As it was' });
        document.querySelector('.topbar')?.append(field);
      });
      await page.locator('#some-field').fill('Changed');
    },
    free: (page) => page.locator('#some-field').fill('As it was'),
  },
  '9 a dialog open': {
    hold: (page) =>
      page
        .getByRole('button', { name: /^Manage/ })
        .first()
        .click(),
    free: (page) => page.keyboard.press('Escape'),
  },
  '9 a menu open': {
    hold: (page) => page.getByRole('button', { name: 'Add a file, an agent or a command' }).click(),
    free: (page) => page.keyboard.press('Escape'),
  },
  '9 a review full screen': {
    blocks: [REVIEW],
    hold: (_page, r) => r.block.locator('.rv-full-btn').click(),
    free: (page) => page.keyboard.press('Escape'),
  },
  '11 a video playing': {
    blocks: [REVIEW],
    hold: (page) =>
      page.evaluate(() => {
        const video = Object.assign(document.createElement('video'), { id: 'a-video' });
        Object.defineProperty(video, 'paused', { value: false, configurable: true });
        document.body.append(video);
      }),
    free: (page) => page.evaluate(() => Object.defineProperty(document.getElementById('a-video'), 'paused', { value: true })).then(() => {}),
  },
  '11 the person in an agent’s app': {
    hold: async (page, r) => {
      const frame = await showsApp(page, r, 'Notes', '<main><input aria-label="Note" /></main>');
      await clickApp(page, 'Notes');
      await expect(frame).toBeFocused();
    },
    free: (page) => page.locator('#composer-input').focus(),
  },
  '10 an upload on its way': {
    hold: async (page) => {
      await page.evaluate(() => {
        const send = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.send = function (body) {
          /** @type {any} */ (window).go = () => send.call(this, body);
        };
      });
      await page.locator('.composer input[type=file]').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') });
      await expect(page.locator('.attachments')).toContainText('uploading');
    },
    free: async (page) => {
      await page.evaluate(() => /** @type {any} */ (window).go());
      await expect(page.locator('.attachments')).not.toContainText('uploading');
    },
  },
};
holdsWhile(test, HOLDS);

test('6, 7 what’s unsent in a conversation that isn’t on screen holds it too', async ({ page }) => {
  const r = await open(page, { blocks: [FORM] });
  await mark(page);
  await page.getByLabel('Your name').fill('Robin');
  const next = app.rt.createThread({
    projectId: Object.keys(app.store.state.projects)[0],
    title: 'Elsewhere',
    personaIds: [app.rt.createPersona({ handle: 'elsewhere' }).id],
  });
  await synced(page, app);
  await page.evaluate((id) => (location.hash = `#/t/${id}`), next.id);
  await expect(page.getByLabel('Your name')).toHaveCount(0);
  starts();
  await synced(page, app);
  await stays(page);
  app.rt.act(r.t.id, r.item().id, 'dismiss', {});
  await loads(page, 'closed since');
});
