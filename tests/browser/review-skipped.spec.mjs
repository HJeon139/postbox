// A file a review can’t take is skipped (#2219, designs/architecture/review-media.md, “One bad file is skipped”): the
// review shows with the rest, and the file’s place in the draft shows its alt text, then why, in Preview and in Lines.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { png } from '../png.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { expectTidyText } from './text-layout.mjs';

const NOT_AN_IMAGE =
  'It isn’t a PNG, JPEG, GIF, WebP, AVIF or SVG picture, or an MP4, MOV, WebM or MKV video (Postbox checks its bytes, not its name). Send one of those instead.';
const CONTENT = [
  '# The run, in pictures',
  '![Before](figs/before.png)',
  '![The run as it happened](figs/clip.zip)',
  '![After](figs/after.png)',
  '![The numbers](figs/numbers.png)',
  'What the recording shows, in words.',
].join('\n\n');

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let projectId;
let folder;
test.beforeAll(async () => {
  app = await startPostbox('review-skipped');
  const { rt, store } = app;
  folder = join(app.root, 'agent-folder');
  await mkdir(join(folder, 'figs'), { recursive: true });
  projectId = Object.values(rt.store.state.projects)[0].id;
  store.emit('project', { ...rt.s.projects[projectId], folder });
  for (const [name, shade] of Object.entries({ before: 0x30, after: 0x80, numbers: 0xc0 }))
    await writeFile(join(folder, `figs/${name}.png`), png(120, 80, 0, shade));
  await writeFile(join(folder, 'figs/clip.zip'), 'PK\x03\x04 not an image');
  await writeFile(join(folder, 'figs/my clip.gif'), png(8, 8));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

/** A conversation where the librarian shows and updates a review with these files, as its calls over MCP do. */
async function room(title) {
  const { rt } = app;
  const t = rt.createThread({ projectId, title, personaIds: [arrange.persona(rt, 'librarian').id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const send = async (tool, content, names) => {
    const block = { id: 'run', type: 'review', version: 1, format: 'markdown', fallback: 'The run', content, files: names.map((n) => ({ path: `figs/${n}` })) };
    const { args, ...given } = await arrange.blockFiles(rt, se.id, tool, { block });
    const r = await rt.toolsFor(se.id)[tool](args, given);
    expect(r.ok, r.message).toBe(true);
  };
  return { t, send };
}
/** The review in the open conversation. */
const reviewOn = (page) => page.locator('[data-block-item]').filter({ has: page.getByRole('radio', { name: 'Preview' }) });
const places = (block) => block.locator('.md-img-failed');
/** The pictures a block drew, by alt text, once each has loaded. */
const drawn = (block) =>
  block.locator('img.md-img').evaluateAll((els) => els.map((i) => `${i.getAttribute('alt')} ${/** @type {HTMLImageElement} */ (i).naturalWidth > 0}`));

test('#2219 a review that names a ZIP shows its other three pictures, and why at the ZIP’s place, in Preview and Lines and after a reload', async ({
  page,
}) => {
  const { t, send } = await room('One bad file');
  await send('show_block', CONTENT, ['before.png', 'clip.zip', 'after.png', 'numbers.png']);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const block = reviewOn(page);
  const shows = async () => {
    await expect.poll(() => drawn(block)).toEqual(['Before true', 'After true', 'The numbers true']);
    await expect(places(block)).toHaveText([`“The run as it happened” isn’t shown. ${NOT_AN_IMAGE}`]);
  };
  const looks = () => places(block).evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).fontSize, getComputedStyle(el).display]);
  const inPreview = await looks();
  for (const view of ['Preview', 'Lines']) {
    await viewRadio(block, view).click();
    await shows();
    expect(await looks(), 'it never reads as the draft’s own text').toEqual(inPreview);
    await page.reload();
    await synced(page, app);
    await expect(viewRadio(block, view)).toBeChecked();
    await shows();
  }
});

test('#2219 a screen reader hears a skipped file’s alt text, then why it isn’t shown', async ({ page }) => {
  const { t, send } = await room('Heard');
  await send('show_block', '![The run as it happened](figs/clip.zip)', ['clip.zip']);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(reviewOn(page).getByRole('region', { name: 'Preview' })).toMatchAriaSnapshot(`
    - region "Preview":
      - paragraph: “The run as it happened” isn’t shown. ${NOT_AN_IMAGE}
  `);
});

test('#2219 a review whose every file is bad still shows, with each one’s why; HTML in a name is text', async ({ page }) => {
  const { t, send } = await room('All bad');
  await writeFile(join(folder, 'figs/<img src=x onerror=alert(1)>.png'), png(8, 8));
  const draft = ['The draft.', '![A clip](<figs/my clip.gif>)', '![Gone](figs/gone.png)', '![<b>Odd</b>](figs/<img src=x onerror=alert(1)>.png)'].join('\n\n');
  await send('show_block', draft, ['my clip.gif', 'gone.png', '<img src=x onerror=alert(1)>.png']);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const block = reviewOn(page);
  const name =
    'Its name can’t be used. A name has only letters, digits, dots, hyphens and underscores, up to 64, and starts with a letter or a digit. Rename it, then send it again.';
  await expect(places(block)).toHaveText([
    `“A clip” isn’t shown. ${name}`,
    '“Gone” isn’t shown. There’s no file at its path. Check the path, then send it again.',
    `“<b>Odd</b>” isn’t shown. ${name}`,
  ]);
  await expect(block.locator('.rv-preview img')).toHaveCount(0);
  await expect(block.getByText('The draft.')).toBeVisible();
});

test('#2219 with the review open, a bad copy of a picture takes the old one’s place with why, and a good one clears it', async ({ page }) => {
  const { t, send } = await room('Bad, then good');
  const draft = '![The run](figs/live.png)';
  await writeFile(join(folder, 'figs/live.png'), png(40, 20));
  await send('show_block', draft, ['live.png']);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const block = reviewOn(page);
  await expect.poll(() => drawn(block)).toEqual(['The run true']);
  await writeFile(join(folder, 'figs/live.png'), 'PK\x03\x04 not an image');
  await send('update_block', draft, ['live.png']);
  await expect(places(block)).toHaveText([`“The run” isn’t shown. ${NOT_AN_IMAGE}`]);
  expect(await drawn(block), 'the old picture is gone').toEqual([]);
  // Why alone changes, which is no revision: the place says the new why.
  await send('update_block', draft, ['before.png']);
  await send('update_block', `${draft}\n\nMore.`, ['before.png', 'gone.png', 'live.png']);
  await writeFile(join(folder, 'figs/live.png'), png(8193, 1));
  await send('update_block', `${draft}\n\nMore.`, ['before.png', 'gone.png', 'live.png']);
  await expect(places(block)).toHaveText([/^“The run” isn’t shown\. It’s 8,193 × 1 px/]);
  await writeFile(join(folder, 'figs/live.png'), png(44, 20));
  await send('update_block', `${draft}\n\nMore.`, ['live.png']);
  await expect.poll(() => drawn(block)).toEqual(['The run true']);
  await expect(places(block)).toHaveCount(0);
});

for (const width of [375, 1280])
  test(`#2219 a skipped file’s place wraps inside the review at ${width} px, in Preview and Lines`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const { t, send } = await room(`Wraps at ${width}`);
    await send('show_block', `${CONTENT}\n\n- ![In a list](figs/my%20clip.gif)\n\n| What | Shown |\n|---|---|\n| Clip | ![In a table](figs/clip.zip) |`, [
      'before.png',
      'clip.zip',
      'my clip.gif',
    ]);
    await page.goto(`${app.origin}/#/t/${t.id}`);
    await synced(page, app);
    const block = reviewOn(page);
    for (const view of ['Preview', 'Lines']) {
      await viewRadio(block, view).click();
      await expect(places(block).filter({ hasText: 'In a list' })).toHaveText([/Its name can’t be used/]);
      await expect(places(block).filter({ hasText: 'In a table' })).toHaveText([/It isn’t a PNG/]);
      await expectTidyText(page);
    }
  });
