// Text a person has selected stays selected while the page draws it again for something they didn’t do: a comment, a
// revision, or Postbox starting again (designs/developing.md, “Design habits”, 14; #2872).

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-selection-kept');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const DRAFT = 'The first words.\n\nThe plan costs ten.\n\nThe last words.';
const picked = (/** @type {import('@playwright/test').Page} */ page) => page.evaluate(() => String(getSelection()));
/** Selects some words, as a drag over them does. @param {import('@playwright/test').Locator} within @param {string} words */
const select = (within, words) =>
  within.evaluate((root, text) => {
    const all = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = /** @type {Text | null} */ (all.nextNode()); t; t = /** @type {Text | null} */ (all.nextNode())) {
      const at = t.data.indexOf(text);
      if (at >= 0) return getSelection()?.setBaseAndExtent(t, at, t, at + text.length);
    }
    throw new Error(`no “${text}”`);
  }, words);
/** Postbox starts again, and the page loads its state. */
async function restarts(/** @type {import('@playwright/test').Page} */ page) {
  const { store } = room.app;
  store.epoch = store.newEpoch();
  for (const told of store.reloaders) told();
  await synced(page, room.app);
}

for (const view of ['Preview', 'Lines'])
  test(`#2872 words selected in the draft’s ${view} stay selected as comments, a revision elsewhere and a restart land`, async ({ page }) => {
    const r = await room.open(page, `Selected in ${view}`, { content: DRAFT });
    await viewRadio(r.block, view).click();
    const doc = r.block.locator('.rv-doc');
    await select(doc, 'plan costs');
    const comment = r.block.getByRole('button', { name: 'Comment', exact: true });
    if (view === 'Preview') await expect(comment).toBeVisible();
    // On the lines above it and its own, each drawn as a thread among the words.
    expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [1, 3].map((line) => ({ line, text: 'Why costs?' })) })).ok).toBe(true);
    await synced(page, room.app);
    await expect(r.block.locator('.rv-one')).toHaveCount(2);
    expect(await picked(page), 'after comments').toBe('plan costs');
    await restarts(page);
    expect(await picked(page), 'after a restart').toBe('plan costs');
    const block = { id: r.blockId, type: 'review', version: 1, fallback: 'x', format: 'markdown', title: 'plan.md' };
    expect((await r.tools('author').update_block({ block: { ...block, content: DRAFT.replace('first words', 'opening words, revised') } })).ok).toBe(true);
    await expect(doc).toContainText('opening words');
    expect(await picked(page), 'after a revision').toBe('plan costs');
    if (view === 'Preview') await expect(comment, 'and can still be commented on').toBeVisible();
    // Words the revision took away have nothing to select.
    expect((await r.tools('author').update_block({ block: { ...block, content: DRAFT.replace('plan costs', 'work takes') } })).ok).toBe(true);
    await expect(doc).toContainText('work takes');
    expect(await picked(page), 'gone').toBe('');
  });

test('#2872 words selected in a comment, and in a message, stay selected as Postbox starts again', async ({ page }) => {
  const r = await room.open(page, 'Selected elsewhere', { content: DRAFT });
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 1, text: 'It seems too high.' }] })).ok).toBe(true);
  await synced(page, room.app);
  await r.block.locator('.rv-one').click();
  await select(r.block.locator('.rv-thread'), 'seems too');
  await restarts(page);
  expect(await picked(page), 'in a comment').toBe('seems too');
  room.app.rt.sendMessage(r.thread.id, { text: 'Some words of my own to keep.' });
  await synced(page, room.app);
  await select(page.locator('#main .item', { hasText: 'words of my own' }), 'of my own');
  await restarts(page);
  expect(await picked(page), 'in a message').toBe('of my own');
});

test('#2872 a revision that changes the selected words doesn’t select the same words elsewhere in the draft', async ({ page }) => {
  const twice = 'Alpha costs ten.\n\nBeta costs ten.\n\nThe end.';
  const r = await room.open(page, 'Selected twice', { content: twice });
  await viewRadio(r.block, 'Preview').click();
  const beta = r.block.locator('.rv-doc p', { hasText: 'Beta' });
  await select(beta, 'costs ten');
  await r.reviseTo(twice.replace('The end', 'The very end'), twice);
  await expect(r.block.locator('.rv-doc')).toContainText('The very end');
  const at = () => page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest('p')?.textContent ?? '');
  expect(await at(), 'a change after them leaves them').toContain('Beta');
  expect(await picked(page)).toBe('costs ten');
  await r.reviseTo(twice.replace('Beta costs ten', 'Beta is free'), twice);
  await expect(r.block.locator('.rv-doc')).toContainText('Beta is free');
  expect(await picked(page)).toBe('');
});

test('#2872 words at the start of a paragraph or a cell, and a whole line, stay as selected, with nothing beside them', async ({ page }) => {
  const content = 'One.\n\nTwo starts here.\n\n| Name | Cost |\n|---|---|\n| Alpha | low price |\n\n$x^2$ and then words.\n\nWords again.';
  const r = await room.open(page, 'Selected at edges', { content });
  const lands = async () => {
    expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 1, text: 'Why?' }] })).ok).toBe(true);
    await synced(page, room.app);
  };
  const doc = r.block.locator('.rv-doc');
  await viewRadio(r.block, 'Preview').click();
  await expect(doc.locator('.md-math.rendered')).toHaveCount(1);
  for (const words of ['Two starts', 'low price', 'then words']) {
    await select(doc, words);
    await lands();
    expect(await picked(page), words).toBe(words);
  }
  await viewRadio(r.block, 'Lines').click();
  await doc.getByText('Two starts here.').click({ clickCount: 3 });
  const line = (await picked(page)).trim();
  expect(line).toBe('Two starts here.');
  await lands();
  expect((await picked(page)).trim(), 'a line pressed three times').toBe(line);
});

test('#2872 a selection made backward, over two messages, stays so as Postbox starts again', async ({ page }) => {
  const r = await room.open(page, 'Selected across', { content: DRAFT });
  for (const text of ['First of two, with $y^2$ in it.', 'Second of two.']) room.app.rt.sendMessage(r.thread.id, { text });
  await synced(page, room.app);
  await expect(page.locator('#main .item', { hasText: 'Second of two.' })).toBeVisible();
  await page.evaluate(() => {
    const textOf = (/** @type {string} */ words) => {
      const all = document.createTreeWalker(/** @type {Element} */ (document.querySelector('#main')), NodeFilter.SHOW_TEXT);
      for (let t = /** @type {Text | null} */ (all.nextNode()); t; t = /** @type {Text | null} */ (all.nextNode())) if (t.data.includes(words)) return t;
      throw new Error(`no “${words}”`);
    };
    getSelection()?.setBaseAndExtent(textOf('Second of'), 6, textOf('First of'), 6);
  });
  const ends = () => page.evaluate(() => [getSelection()?.anchorNode?.textContent, getSelection()?.anchorOffset, getSelection()?.focusOffset]);
  const was = await ends();
  await restarts(page);
  expect(await ends()).toEqual(was);
});

test('#2872 a comment, and the draft’s last paragraph, pressed three times stay as selected', async ({ page }) => {
  const r = await room.open(page, 'Pressed three times', { content: DRAFT });
  const lands = async (/** @type {string} */ text) => {
    expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 1, text }] })).ok).toBe(true);
    await synced(page, room.app);
  };
  await lands('Why is this so?');
  await r.block.locator('.rv-one').click();
  await r.block.locator('.rv-doc').getByText('The last words.').click({ clickCount: 3 });
  await lands('And this?');
  expect((await picked(page)).trim(), 'the last paragraph').toBe('The last words.');
  await r.block.locator('.rv-thread .c').getByText('Why is this so?').click({ clickCount: 3 });
  await lands('Or that?');
  expect((await picked(page)).trim(), 'the comment').toBe('Why is this so?');
  await restarts(page);
  expect((await picked(page)).trim(), 'and after a restart').toBe('Why is this so?');
});

test('#2872 a selection that ends in a formula is let go, not cut short', async ({ page }) => {
  const r = await room.open(page, 'Ends in math', { content: 'Mass is $x^2$\n\nThe end.' });
  await expect(r.block.locator('.rv-doc .md-math.rendered')).toHaveCount(1);
  await r.block
    .locator('.rv-doc p')
    .first()
    .evaluate((p) => getSelection()?.selectAllChildren(p));
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 3, text: 'Why?' }] })).ok).toBe(true);
  await synced(page, room.app);
  expect(await picked(page)).toBe('');
});
