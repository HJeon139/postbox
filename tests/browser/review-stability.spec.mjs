// A review keeps the person’s place while agents work on it (designs/review-experience.md, “Revisions don’t move the
// person”), on the many-revision fixture (tests/browser/review-rounds.mjs) at revision 10, in the conversation and in
// a topic thread: a revision, or a burst of reviewers’ comments, leaves the person’s open comment box with its text,
// caret and focus.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { select, viewRadio } from './review.mjs';
import { draftAt, roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-stability');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** Opens a comment box on a paragraph’s own word in Preview, and types in it, with the caret moved back 4. */
async function typing(page, r, word) {
  await viewRadio(r.block, 'Preview').click();
  await select(r.block, word);
  await r.block.locator('.rv-sel').click();
  const box = r.block.getByRole('textbox', { name: `Comment on “${word}”` });
  await expect(box).toBeFocused();
  await page.keyboard.insertText('Half a thought');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  return box;
}
/** Paragraph i in Preview. */
const paragraph = (block, i) => block.locator('.rv-preview .md > p', { hasText: new RegExp(`^Paragraph ${i} `) });
const topOf = (el) => el.evaluate((x) => x.getBoundingClientRect().top);
/** The author revises the review to a text of the spec’s own, outside the fixture’s rounds. */
async function revise(page, r, content, previous) {
  const block = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'The storage plan', format: 'markdown', content, previous };
  const revised = r.tools('author').update_block({ block });
  expect(revised.ok, revised.message).toBe(true);
  await synced(page, room.app);
}
const caret = (box) => box.evaluate((x) => /** @type {HTMLTextAreaElement} */ (x).selectionStart);

for (const topic of [false, true]) {
  const where = topic ? 'in a topic thread' : 'in the conversation';

  test(`${where}, a revision keeps the open comment box with its text, caret and focus, and keys go on into it`, async ({ page }) => {
    const r = await room.open(page, `Box kept${topic ? ', topic' : ''}`, { topic, revisions: 10 });
    const box = await typing(page, r, 'shard49');
    r.round();
    await synced(page, room.app);
    await expect.poll(() => r.itemOf().revision).toBe(11);
    await expect(box, 'the box stays open').toBeVisible();
    await expect.soft(box, 'its text').toHaveValue('Half a thought');
    await expect.soft(box, 'its focus').toBeFocused();
    expect.soft(await caret(box), 'its caret').toBe(10);
    await page.keyboard.type('!');
    await expect.soft(box, 'what’s typed next goes in it').toHaveValue('Half a tho!ught');
  });

  test(`${where}, a revision keeps Preview and the paragraph at the top of the view, and its notice offers the changes`, async ({ page }) => {
    const r = await room.open(page, `View kept${topic ? ', topic' : ''}`, { topic, revisions: 10 });
    await viewRadio(r.block, 'Preview').click();
    const reading = paragraph(r.block, 40);
    await reading.evaluate((x) => x.scrollIntoView({ block: 'start' }));
    await settled(page);
    const at = await topOf(reading);
    r.round();
    await synced(page, room.app);
    await expect(r.block.locator('.stale-note')).toBeVisible();
    await expect.soft(r.block.getByRole('status'), 'the notice').toHaveText('Revision 11 arrived. Your comments are kept.Show changes');
    await settled(page);
    await expect.soft(viewRadio(r.block, 'Preview'), 'Preview stays').toHaveAttribute('aria-checked', 'true');
    expect.soft(Math.abs((await topOf(reading)) - at), 'the paragraph at the top stays there').toBeLessThan(2);
    await r.block.getByRole('button', { name: 'Show changes', exact: true }).click();
    await expect.soft(viewRadio(r.block, 'Lines'), 'Show changes opens Lines').toHaveAttribute('aria-checked', 'true');
    const diff = r.block.getByRole('radiogroup', { name: 'Changes' }).getByRole('radio', { name: 'Diff v10 → v11', exact: true });
    await expect.soft(diff, 'with the diff, and focus').toBeFocused();
    await expect.soft(diff).toHaveAttribute('aria-checked', 'true');
    await expect.soft(r.block.getByRole('button', { name: 'Show changes', exact: true }), 'not offered while the diff is open').toHaveCount(0);
  });

  test(`${where}, a burst of reviewers’ comments leaves the open comment box where it is, with its focus`, async ({ page }) => {
    const r = await room.open(page, `Burst${topic ? ', topic' : ''}`, { topic, revisions: 10 });
    // On paragraph 43, the one after a paragraph @perf comments on in each round at revision 10.
    const box = await typing(page, r, 'schema43');
    // The box at the foot of the view, so the new threads land between it and the top of the view.
    await box.evaluate((x) => x.scrollIntoView({ block: 'end' }));
    await settled(page);
    const at = await topOf(box);
    // Three rounds of every reviewer’s comments, many of them on lines above the box.
    for (let i = 0; i < 3; i++) {
      r.comment();
      await synced(page, room.app);
    }
    await expect(r.block.locator('.rv-thread .meta b', { hasText: /^critic$/ })).not.toHaveCount(0);
    await settled(page);
    expect.soft(Math.abs((await topOf(box)) - at), 'the box stays under the pointer').toBeLessThan(2);
    await expect.soft(box, 'with its focus').toBeFocused();
    await expect.soft(box).toHaveValue('Half a thought');
  });
}

test('the person’s draft comment renders its Markdown and newlines, as a sent one does', async ({ page }) => {
  const r = await room.open(page, 'Draft Markdown', { revisions: 10 });
  await viewRadio(r.block, 'Lines').click();
  await r.block.locator('.g-mark[data-line="3"]').click();
  await page.keyboard.insertText('Line one with **bold**\n\n- item a\n- item b');
  await page.keyboard.press('Control+Enter');
  const draft = r.block.locator('.rv-thread', { has: page.locator('.status-tag.draft') });
  await expect.soft(draft.locator('strong'), 'bold, drawn').toHaveText('bold');
  await expect.soft(draft.locator('li'), 'a list, an item a line').toHaveText(['item a', 'item b']);
  await expect.soft(draft, 'no Markdown left showing').not.toContainText('**');
});

/**
 * The line numbers of 3 digits or more in a block’s Lines that the diff’s sign covers, and how many it checked, by
 * kind: a line’s gutter, and the gutter a table row or list item puts in the gutter column (g-abs).
 */
const signClashes = (block) =>
  block.evaluate((b) => {
    const checked = { line: 0, unit: 0 };
    const clashes = [];
    const lines = [...b.querySelectorAll('.rv-line.add > .g-ln, .rv-line.del > .g-ln')];
    const units = [...b.querySelectorAll(':is(.rv-u.add, .rv-u.mod, .rv-u.del) > .g-abs, :is(.rv-u.add, .rv-u.mod, .rv-u.del) > :first-child > .g-abs')];
    for (const ln of [...lines, ...units]) {
      const n = ln.querySelector('.g-mark')?.firstChild ?? [...ln.childNodes].find((c) => c.nodeType === Node.TEXT_NODE);
      if (!n || !/^\d{3,}$/.test(n.textContent ?? '')) continue;
      checked[ln.classList.contains('g-abs') ? 'unit' : 'line']++;
      const range = document.createRange();
      range.selectNodeContents(n);
      const sign = getComputedStyle(ln, '::before');
      const ctx = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
      ctx.font = `${sign.fontWeight} ${sign.fontSize} ${sign.fontFamily}`;
      const signRight = ln.getBoundingClientRect().left + parseFloat(sign.left) + ctx.measureText(sign.content.replace(/"/g, '')).width;
      if (signRight > range.getBoundingClientRect().left) clashes.push(n.textContent);
    }
    return { checked, clashes };
  });

test('in Lines, the diff’s + and − leave a 3-digit line number whole', async ({ page }) => {
  // Revision 6 rewords paragraph 42, on line 109: the page opens on its diff in Lines.
  const r = await room.open(page, 'Wide numbers', { revisions: 6 });
  await expect(viewRadio(r.block, 'Lines')).toHaveAttribute('aria-checked', 'true');
  await expect(r.block.locator('.rv-line.add .g-mark', { hasText: /^\d{3}$/ })).not.toHaveCount(0);
  await settled(page);
  const { checked, clashes } = await signClashes(r.block);
  expect(checked.line, 'lines checked').toBeGreaterThan(0);
  expect(clashes, 'line numbers the sign covers').toEqual([]);
});

test('in Lines, the diff’s signs leave a 4-digit line number whole, on lines, list items and table rows', async ({ page }) => {
  // Past line 2,000: plain lines, then a list and a table, which Lines draws whole with a gutter per item and row.
  const prose = Array.from({ length: 1020 }, (_v, i) => `Line ${i + 1} of the long draft.`).join('\n\n');
  const was = `${prose}\n\n- First item\n- Second item\n\n| Name | Cost |\n|---|---|\n| Alpha | low |\n| Beta | high |`;
  const now = `${prose}\n\nA line added at the end.\n\n- First item\n- An item added\n- Second item\n\n| Name | Cost |\n|---|---|\n| Alpha | low |\n| Gamma | added |`;
  const r = await room.open(page, 'Four-digit numbers', { content: was });
  await revise(page, r, now, was);
  await r.block.getByRole('button', { name: 'Show changes', exact: true }).click();
  await expect(r.block.locator('.rv-line.add .g-mark', { hasText: /^\d{4}$/ })).not.toHaveCount(0);
  await settled(page);
  const { checked, clashes } = await signClashes(r.block);
  expect.soft(checked.line, 'lines checked').toBeGreaterThan(0);
  expect.soft(checked.unit, 'list items and table rows checked').toBeGreaterThan(1);
  expect(clashes, 'line numbers the sign covers').toEqual([]);
});

test('a topic thread opens at the top of the review waiting on the person, not past it', async ({ page }) => {
  const r = await room.open(page, 'Opens at the top', { topic: true, revisions: 10 });
  const body = page.locator('.sp-body');
  await expect.poll(() => body.evaluate((b) => b.scrollHeight > 2 * b.clientHeight), { message: 'a review taller than the panel' }).toBe(true);
  await settled(page);
  // The review’s item: its speaker line, then the block.
  const gap = await r.block.evaluate(
    (b) =>
      /** @type {Element} */ (b.closest('[data-key]')).getBoundingClientRect().top - /** @type {Element} */ (b.closest('.sp-body')).getBoundingClientRect().top,
  );
  expect(Math.abs(gap), 'the review’s top at the top of the panel').toBeLessThan(2);
});

test('a revision or reviewers’ comments leave focus on the review’s own control: a view, a verdict or Submit review', async ({ page }) => {
  const r = await room.open(page, 'Focus on controls', { revisions: 10 });
  const controls = {
    'the Preview radio': viewRadio(r.block, 'Preview'),
    'a verdict': r.block.getByRole('radiogroup', { name: 'Verdict' }).getByRole('radio', { name: 'Approve', exact: true }),
    'Submit review': r.block.getByRole('button', { name: 'Submit review', exact: true }),
  };
  for (const [name, control] of Object.entries(controls))
    for (const [what, act] of /** @type {[string, () => void][]} */ ([
      ['a revision', r.round],
      ['reviewers’ comments', r.comment],
    ])) {
      await control.focus();
      act();
      await synced(page, room.app);
      await expect.soft(control, `${name} keeps focus over ${what}`).toBeFocused();
    }
});

test('a revision that deletes the text an open comment box quotes keeps the box, and says its text changed', async ({ page }) => {
  const r = await room.open(page, 'Quote gone', { revisions: 10 });
  await typing(page, r, 'schema43');
  const gone = draftAt(10)
    .split('\n')
    .filter((t) => !t.startsWith('Paragraph 43 '))
    .join('\n');
  await revise(page, r, gone, draftAt(10));
  const open = r.block.locator('.rv-thread', { has: page.locator('textarea[data-new-comment]') });
  await expect(open, 'the box stays open').toBeVisible();
  await expect.soft(open.locator('textarea'), 'with its text').toHaveValue('Half a thought');
  await expect.soft(open.locator('textarea'), 'and focus').toBeFocused();
  await expect.soft(open, 'it says its text changed').toContainText('Its text changed');
  await expect.soft(open.locator('q.rv-quote'), 'and what it quoted').toHaveText('schema43');
  // Added, it’s a draft comment that says so too.
  await page.keyboard.press('Control+Enter');
  const draft = r.block.locator('.rv-thread', { has: page.locator('.status-tag.draft') });
  await expect.soft(draft.locator('.status-tag', { hasText: 'Its text changed' }), 'the draft says so').toBeVisible();
});

/** Grows the review by 300 px above everything in it, as a diagram or an image sizing itself would. */
const growAbove = (block) =>
  block.evaluate((b) => b.querySelector('.rv-box')?.prepend(Object.assign(document.createElement('div'), { style: 'height: 300px' })));

test('a box opened on a selection in Preview stays open, with its text, in Lines and back in Preview', async ({ page }) => {
  const r = await room.open(page, 'Box across views', { revisions: 10 });
  await typing(page, r, 'shard49');
  for (const view of ['Lines', 'Preview']) {
    await viewRadio(r.block, view).click();
    await expect.soft(r.block.getByRole('textbox', { name: 'Comment on “shard49”' }), `open in ${view}, with its text`).toHaveValue('Half a thought');
  }
});

test('paragraphs inserted above the view leave the paragraph at its top where it was', async ({ page }) => {
  // Revision 7 inserts three paragraphs near the top of the draft.
  const r = await room.open(page, 'Inserted above', { revisions: 6 });
  await viewRadio(r.block, 'Preview').click();
  const reading = paragraph(r.block, 40);
  await reading.evaluate((x) => x.scrollIntoView({ block: 'start' }));
  await settled(page);
  const at = await topOf(reading);
  r.round();
  await synced(page, room.app);
  await expect(r.block.getByRole('status')).toContainText('Revision 7 arrived.');
  await settled(page);
  expect(Math.abs((await topOf(reading)) - at), 'the paragraph at the top stays there').toBeLessThan(2);
});

test('typing in the open box during a burst of comments keeps it held as the block grows above it', async ({ page }) => {
  const r = await room.open(page, 'Typing in a burst', { revisions: 10 });
  const box = await typing(page, r, 'schema43');
  await box.evaluate((x) => x.scrollIntoView({ block: 'end' }));
  await settled(page);
  const at = await topOf(box);
  r.comment();
  await synced(page, room.app);
  await page.keyboard.type(' more');
  // Just above the box, below the middle of the view, which the transcript itself holds.
  await box.evaluate((x) => x.closest('.rv-thread')?.before(Object.assign(document.createElement('div'), { style: 'height: 300px' })));
  await settled(page);
  expect.soft(Math.abs((await topOf(box)) - at), 'the box stays where it was').toBeLessThan(2);
  await expect.soft(box).toHaveValue('Half a tho moreught');
});

test('once the person scrolls, the review no longer pulls the view back as the block grows', async ({ page }) => {
  const r = await room.open(page, 'Hold ends', { revisions: 10 });
  await viewRadio(r.block, 'Preview').click();
  const reading = paragraph(r.block, 40);
  await reading.evaluate((x) => x.scrollIntoView({ block: 'start' }));
  r.comment();
  await synced(page, room.app);
  await page.mouse.move(640, 450);
  await page.mouse.wheel(0, 120);
  await settled(page);
  const at = await topOf(reading);
  await growAbove(r.block);
  await settled(page);
  // The transcript keeps what’s under the pointer as the block grows; the review’s own hold, ended by the wheel,
  // doesn’t pull the view back to where it was before the person scrolled.
  expect(Math.abs((await topOf(reading)) - at), 'the view stays where the person scrolled it').toBeLessThan(2);
});

test('a topic thread whose newest item is a long message, not a review, opens at its end', async ({ page }) => {
  const r = await room.open(page, 'Long message, topic', { topic: true, content: '# A short plan\n\nOne paragraph.' });
  const long = Array.from({ length: 80 }, (_v, i) => `Finding ${i + 1}: the plan needs a number here.`).join('\n\n');
  arrange.post(room.app.rt, r.where, { kind: 'agent', text: long });
  await page.reload();
  await synced(page, room.app);
  const body = page.locator('.sp-body');
  await expect(body.getByText('Finding 80:')).toBeAttached();
  await expect.poll(() => body.evaluate((b) => b.scrollHeight > 2 * b.clientHeight), { message: 'a message taller than the panel' }).toBe(true);
  await settled(page);
  expect(await body.evaluate((b) => Math.round(b.scrollHeight - b.clientHeight - b.scrollTop)), 'at its end').toBeLessThanOrEqual(2);
});

test('a topic thread whose waiting review is shorter than the panel still follows its end as messages arrive', async ({ page }) => {
  const r = await room.open(page, 'Short, topic', { topic: true, content: '# A short plan\n\nOne paragraph.' });
  await settled(page);
  for (let i = 1; i <= 30; i++) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `Note ${i} on the plan.` });
  await synced(page, room.app);
  await expect(page.locator('.sp-body').getByText('Note 30 on the plan.'), 'the newest message in view').toBeInViewport();
});
