// A comment shows right after what it’s on, not at the end of the list, table or quote that holds it: after its own
// bullet, above that bullet’s sub-list; after its table row; after its paragraph of a quote. In Preview and in Lines, for
// comments others sent and for one the person writes there, whose marks leave out the comments between the words.

import { expect, test } from '@playwright/test';
import { reviewIn } from '../review-item.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { commentOn, reviewRoom, select, viewRadio } from './review.mjs';

/** @type {Awaited<ReturnType<typeof reviewRoom>>} */
let room;
test.beforeAll(async () => {
  room = await reviewRoom('review-beside-item');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);
test.use({ colorScheme: 'light' });

const bullets = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => `- Bullet ${i + 1} says one thing`);
const CONTENT = [
  ...bullets(30), // lines 1 to 30
  '- Parent item', // 31
  '  - Child one', // 32
  '  - Child two', // 33
  '- Last bullet', // 34
  '',
  '| Name | Cost |', // 36
  '|---|---|',
  '| Alpha | low |', // 38
  '| Beta | high |', // 39
  '| Gamma | none |', // 40
  '',
  '> Quoted first.', // 42
  '>',
  '> Quoted second.', // 44
  '',
  '1. Step one', // 46
  '',
  '   More on step one.', // 48
  '2. Step two', // 49
  '',
  'The end.', // 51
].join('\n');

/** A conversation whose review is CONTENT, with @reader’s comments on these lines. */
async function listed(page, title, /** @type {number[]} */ lines, content = CONTENT) {
  const r = await room.withReview(page, title);
  const id = `list-${r.thread.id}`;
  const block = { id, type: 'review', version: 1, title: 'list.md', fallback: 'A list', format: 'markdown', content };
  const { rt } = room.app;
  const made = await rt.toolsFor(r.sessionOf('drafter').id).show_block({ block });
  expect(made.ok, made.message).toBe(true);
  if (lines.length) {
    const comments = lines.map((line) => ({ line, text: `About ${line}.` }));
    const said = await rt.toolsFor(r.sessionOf('reader').id).review_block({ blockId: id, verdict: 'comment', comments });
    expect(said.ok, said.message).toBe(true);
  }
  await room.idle();
  await synced(page, room.app);
  const node = page.locator(`[data-block-item="${reviewIn(rt, r.thread.id, id).id}"]`);
  await expect(node).toBeVisible();
  return node;
}

/** The text just before and just after each thread, in reading order, outside any thread. */
const around = (/** @type {import('@playwright/test').Locator} */ block) =>
  block.evaluate((b) => {
    const doc = /** @type {HTMLElement} */ (b.querySelector('.rv-doc'));
    const read = (/** @type {Element} */ t, /** @type {string} */ way) => {
      const walk = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
      walk.currentNode = t;
      for (;;) {
        // Past the thread’s own text, on the way on.
        const n = way === 'before' ? walk.previousNode() : walk.nextNode();
        if (!n) return '';
        if (n.parentElement?.closest('.rv-thread, .g-ln, .rv-sel') || !n.textContent?.trim()) continue;
        return n.textContent.trim();
      }
    };
    return [...doc.querySelectorAll('.rv-thread')].map((t) => [/About \d+/.exec(t.textContent ?? '')?.[0], read(t, 'before'), read(t, 'after')]);
  });

for (const view of ['Preview', 'Lines'])
  test(`in ${view}, each comment is right after its own bullet, row or paragraph`, async ({ page }) => {
    const block = await listed(page, `Beside, ${view}`, [2, 30, 31, 32, 38, 42, 46]);
    await viewRadio(block, view).click();
    await expect(block.locator('.rv-thread')).toHaveCount(7);
    expect(await around(block)).toEqual([
      ['About 2', 'Bullet 2 says one thing', 'Bullet 3 says one thing'],
      ['About 30', 'Bullet 30 says one thing', 'Parent item'],
      ['About 31', 'Parent item', 'Child one'],
      ['About 32', 'Child one', 'Child two'],
      ['About 38', 'low', 'Beta'],
      ['About 42', 'Quoted first.', 'Quoted second.'],
      // In Lines an item is one target, with its second paragraph; Preview shows the paragraph itself.
      view === 'Preview' ? ['About 46', 'Step one', 'More on step one.'] : ['About 46', 'More on step one.', 'Step two'],
    ]);
  });

test('a comment the person writes on a bullet opens and stays beside it', async ({ page }) => {
  const block = await listed(page, 'Writing', []);
  await viewRadio(block, 'Preview').click();
  await select(block, 'Bullet 3 ');
  await block.locator('.rv-sel').click();
  const box = block.locator('.rv-preview textarea');
  await expect(box).toBeFocused();
  const gap = await box.evaluate((t) => {
    const li = [...document.querySelectorAll('.rv-preview li')].find((l) => l.textContent?.startsWith('Bullet 3 '));
    return /** @type {Element} */ (t.closest('.rv-thread')).getBoundingClientRect().top - /** @type {Element} */ (li).getBoundingClientRect().top;
  });
  expect(gap, 'the box is right under its bullet').toBeLessThan(40);
  await page.keyboard.insertText('Which thing?');
  await page.keyboard.press('Control+Enter');
  const said = block.locator('.rv-preview .rv-thread', { hasText: 'Which thing?' });
  await expect(said).toBeVisible();
  expect(await said.evaluate((t) => t.closest('li')?.textContent?.startsWith('Bullet 3 '))).toBe(true);
  // Text in the comment isn’t the draft’s, so selecting it offers no Comment button.
  await said.evaluate((t) => {
    const words = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) if (words.currentNode.textContent?.includes('Which thing?')) break;
    getSelection()?.selectAllChildren(/** @type {Node} */ (words.currentNode.parentNode));
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect(block.locator('.rv-sel')).toBeHidden();
  await commentOn(page, block, 'Beta', 'Why high?');
  expect(await around(block)).toEqual([
    [undefined, 'Bullet 3 says one thing', 'Bullet 4 says one thing'],
    [undefined, 'high', 'Gamma'],
  ]);
});

test('the mark of a comment on several bullets leaves out the comments between them', async ({ page }) => {
  const block = await listed(page, 'Across', [5]);
  await viewRadio(block, 'Preview').click();
  await block.evaluate((b) => {
    const run = (/** @type {number} */ n) => /** @type {Node} */ (b.querySelector(`.rv-preview [data-sl="${n}"]`)?.firstChild);
    getSelection()?.setBaseAndExtent(run(4), 0, run(7), 8);
  });
  await block.locator('.rv-sel').click();
  await page.keyboard.insertText('All of these.');
  await page.keyboard.press('Control+Enter');
  const marked = () =>
    page.evaluate(() =>
      [.../** @type {Iterable<Range>} */ (/** @type {unknown} */ (CSS.highlights.get('rv-quote') ?? []))]
        .filter((r) => r.startContainer.isConnected)
        .map((r) => r.toString())
        .join('|'),
    );
  await expect.poll(marked).toContain('Bullet 7');
  expect(await marked()).toContain('Bullet 5 says one thing');
  expect(await marked(), 'no words of a comment are marked').not.toMatch(/About 5|All of these/);
});

test('comments on one bullet, row or quoted paragraph don’t overlap, and one in a table has room, whatever its width', async ({ page }) => {
  const wide = ['', `| ${'Wide column | '.repeat(20)}`, `|${'---|'.repeat(20)}`, `| ${'a long enough cell | '.repeat(20)}`]; // the row on line 55
  const block = await listed(page, 'Room', [2, 2, 2, 31, 31, 38, 38, 42, 42, 55], `${CONTENT}\n${wide.join('\n')}`);
  await viewRadio(block, 'Preview').click();
  await expect(block.locator('.rv-thread')).toHaveCount(10);
  const gaps = await block.evaluate((b) =>
    [...b.querySelectorAll('.rv-thread + .rv-thread')].map((t) =>
      Math.round(t.getBoundingClientRect().top - /** @type {Element} */ (t.previousElementSibling).getBoundingClientRect().bottom),
    ),
  );
  expect(gaps).toEqual([2, 2, 2, 2, 2]);
  const inTable = await block.evaluate((b) => {
    const doc = /** @type {Element} */ (b.querySelector('.rv-doc')).getBoundingClientRect();
    return [...b.querySelectorAll('td > .rv-thread')].map((t) => {
      const r = t.getBoundingClientRect();
      return { room: r.width > 400, inSight: r.left >= doc.left && r.right <= doc.right };
    });
  });
  expect(inTable).toEqual(Array(3).fill({ room: true, inSight: true }));
});
