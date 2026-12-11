// A review uses the width it’s given (#179, #486): in Lines, an image wider than the review fits it, as it does in
// Preview, so one wide figure doesn’t widen every line past the review’s edge; and a topic thread’s full screen gives
// its review the window’s width, past the message column, as the conversation does, while its messages keep to it.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { png } from '../png.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';

const LONG = 'A paragraph long enough to wrap across the review’s whole width, so its lines show where the review’s edge is. '.repeat(3);
const CONTENT = `# Figures\n\n${LONG}\n\n![Wide](figs/wide.png)\n\nThe end.`;

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let projectId;
test.beforeAll(async () => {
  app = await startPostbox('review-full-width');
  const { rt, store } = app;
  const folder = join(app.root, 'agent-folder');
  await mkdir(join(folder, 'figs'), { recursive: true });
  // Wider than any window the tests use.
  await writeFile(join(folder, 'figs/wide.png'), png(3000, 200, 0, 0x60));
  projectId = Object.values(rt.store.state.projects)[0].id;
  store.emit('project', { ...rt.s.projects[projectId], folder });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 2400, height: 1000 }, colorScheme: 'light' });

/**
 * The librarian shows the draft with its wide figure, in the conversation or in a topic thread started from the
 * person’s message, as a turn there would. Returns the conversation, the thread it’s in and its block’s item.
 * @param {string} title @param {{ inTopic: boolean }} opts
 */
async function showWide(title, { inTopic }) {
  const { rt, store } = app;
  const t = rt.createThread({ projectId, title, personaIds: [arrange.persona(rt, 'librarian').id] });
  const root = arrange.post(rt, t.id, { kind: 'user', text: 'Show the figures in a thread.' });
  const where = inTopic ? rt.startTopic(t.id, root.id).threadId : t.id;
  const [se] = arrange.sessionsIn(rt, t.id);
  const block = { id: 'figures', type: 'review', version: 1, format: 'markdown', fallback: 'A draft with a wide figure', content: CONTENT };
  const { args, files } = await arrange.blockFiles(rt, se.id, 'show_block', { block: { ...block, files: [{ path: 'figs/wide.png' }] } });
  const shown = rt.toolsFor(se.id, { id: `tu_${title}`, sessionId: se.id, threadId: where, segment: null }).show_block(args, { files });
  expect(shown.ok, shown.message).toBe(true);
  const item = store.items(where).find((i) => i.kind === 'block' && i.block.id === 'figures');
  return { t, where, item };
}

/** What Lines lays out: the review’s width, how wide its lines run, and its images’ widths. @param {import('@playwright/test').Locator} block */
const linesLayout = (block) =>
  block.evaluate((b) => {
    const doc = /** @type {HTMLElement} */ (b.querySelector('.rv-doc'));
    return {
      width: doc.clientWidth,
      runs: doc.scrollWidth,
      images: [...doc.querySelectorAll('img')].map((i) => {
        const r = i.getBoundingClientRect();
        return { width: Math.round(r.width), height: Math.round(r.height) };
      }),
    };
  });

for (const inTopic of [false, true])
  test(`in Lines, an image wider than the review fits it, and its lines keep to the review’s width, ${inTopic ? 'in a topic thread’s panel' : 'in the conversation'}`, async ({
    page,
  }) => {
    const { t, where, item } = await showWide(inTopic ? 'Lines in a panel' : 'Lines in the conversation', { inTopic });
    await page.goto(`${app.origin}/#/t/${t.id}${inTopic ? `/side/${where}` : ''}`);
    await synced(page, app);
    const block = page.locator(`[data-block-item="${item.id}"]`);
    await expect(block.locator('.rv-preview img')).toBeVisible();
    await viewRadio(block, 'Lines').click();
    await expect(block.locator('.rv-doc:not(.rv-preview) img')).toBeVisible();
    await settled(page);
    const lines = await linesLayout(block);
    expect(lines.width, 'the review has room to lay out').toBeGreaterThan(200);
    expect(lines.runs, 'no line runs past the review’s edge').toBeLessThanOrEqual(lines.width);
    const [image] = lines.images;
    expect(image.width, 'the image is drawn no wider than the review').toBeLessThanOrEqual(lines.width);
    // Its width and height attributes are its natural size: scaled to fit, it keeps its shape (3000 × 200).
    expect(Math.abs(image.height - (image.width * 200) / 3000), `drawn ${image.width} × ${image.height}, in proportion`).toBeLessThanOrEqual(2);
  });

test('a topic thread’s full screen gives its review the window’s width, and its messages keep to the column', async ({ page }) => {
  const { t, where, item } = await showWide('Full screen', { inTopic: true });
  arrange.post(app.rt, where, { kind: 'user', text: 'A message in the thread.' });
  await page.goto(`${app.origin}/#/t/${t.id}/side/${where}`);
  await synced(page, app);
  const block = page.locator(`[data-block-item="${item.id}"]`);
  await expect(block).toBeVisible();
  await page.locator('#thread-full').click();
  await expect(page.locator('.sidepanel.pane-full')).toBeVisible();
  await settled(page);
  const widths = await page.evaluate((id) => {
    const w = (/** @type {Element | null} */ e) => Math.round(e?.getBoundingClientRect().width ?? 0);
    const message = [...document.querySelectorAll('.sidepanel .col.turn')].find((c) => c.textContent?.includes('A message in the thread.'));
    const column = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--col-w'));
    return { window: innerWidth, block: w(document.querySelector(`[data-block-item="${id}"]`)), message: w(message ?? null), column };
  }, item.id);
  expect(widths.block, 'the review is wider than the message column').toBeGreaterThan(widths.column);
  expect(widths.block, 'it takes most of the window').toBeGreaterThan(widths.window * 0.9);
  expect(widths.message, 'a message keeps to the column').toBeLessThanOrEqual(widths.column);
});
