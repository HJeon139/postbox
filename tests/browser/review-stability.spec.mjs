// A review keeps the person’s place while agents work on it (designs/review-experience.md, “Revisions don’t move the
// person”), on the many-revision fixture (tests/browser/review-rounds.mjs) at revision 10, in the conversation and in
// a topic thread: a revision, or a burst of reviewers’ comments, leaves the person’s open comment box with its text,
// caret and focus.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { select, viewRadio } from './review.mjs';
import { draftAt, lineOf, roundsRoom } from './review-rounds.mjs';
import { moved } from './review-wheel.mjs';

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
/** Paragraph i at the top of the view, and staying there: while the draft’s diagram draws, the page grows and can follow its end. */
async function readingAt(r, i) {
  await viewRadio(r.block, 'Preview').click();
  const reading = paragraph(r.block, i);
  await expect(async () => {
    await reading.evaluate((x) => x.scrollIntoView({ block: 'start' }));
    for (let k = 0; k < 3; k++) await settled(r.block.page());
    // At the top of what scrolls, or the review holds a line above it, and what a revision puts between moves it.
    const top = await reading.evaluate((x) => x.getBoundingClientRect().top - (x.closest('.sp-body')?.getBoundingClientRect().top ?? 0));
    expect(Math.abs(top)).toBeLessThan(20);
  }).toPass();
  await expect(r.block.page().locator('.transcript', { has: r.block }), 'short of the end, which the page would follow').toHaveAttribute(
    'data-view-mode',
    'reading',
  );
  return reading;
}
const topOf = (el) => el.evaluate((x) => x.getBoundingClientRect().top);
const caret = (box) => box.evaluate((x) => /** @type {HTMLTextAreaElement} */ (x).selectionStart);

for (const topic of [false, true]) {
  const where = topic ? 'in a topic thread' : 'in the conversation';

  test(`${where}, a revision keeps the open comment box with its text, caret and focus, and keys go on into it`, async ({ page }) => {
    const r = await room.open(page, `Box kept${topic ? ', topic' : ''}`, { topic, revisions: 10 });
    const box = await typing(page, r, 'shard49');
    await r.round();
    await synced(page, room.app);
    await expect.poll(() => r.itemOf().revision).toBe(11);
    await expect(box, 'the box stays open').toBeVisible();
    await expect.soft(box, 'its text').toHaveValue('Half a thought');
    await expect.soft(box, 'its focus').toBeFocused();
    expect.soft(await caret(box), 'its caret').toBe(10);
    await page.keyboard.type('!');
    await expect.soft(box, 'what’s typed next goes in it').toHaveValue('Half a tho!ught');
  });

  test(`${where}, a revision keeps Preview and the paragraph at the top of the view, and Changes shows what it changed`, async ({ page }) => {
    const r = await room.open(page, `View kept${topic ? ', topic' : ''}`, { topic, revisions: 10 });
    const reading = await readingAt(r, 25);
    await settled(page);
    const at = await topOf(reading);
    await r.round();
    await synced(page, room.app);
    await expect(r.block.locator('.rv-revision')).toContainText('Revision 11');
    await settled(page);
    await expect.soft(viewRadio(r.block, 'Preview'), 'Preview stays').toHaveAttribute('aria-checked', 'true');
    expect.soft(Math.abs((await topOf(reading)) - at), 'the paragraph at the top stays there').toBeLessThan(2);
    await viewRadio(r.block, 'Changes').click();
    await expect.soft(viewRadio(r.block, 'Changes'), 'with focus').toBeFocused();
    await expect.soft(r.block.locator('.app-note')).toHaveText('Changes since revision 10');
    // Far down a long draft, the first change is brought into view.
    await expect.soft(r.block.locator('.rv-line.add > .tx, .rv-line.del > .tx').first()).toBeInViewport();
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

test('a revision or reviewers’ comments leave focus on the review’s own control: a view, a verdict or Submit review', async ({ page }) => {
  const r = await room.open(page, 'Focus on controls', { revisions: 10 });
  const controls = {
    'the Preview radio': viewRadio(r.block, 'Preview'),
    'a verdict': r.block.getByRole('radiogroup', { name: 'Verdict' }).getByRole('radio', { name: 'Approve', exact: true }),
    'Submit review': r.block.getByRole('button', { name: 'Submit review', exact: true }),
  };
  for (const [name, control] of Object.entries(controls))
    for (const [what, act] of /** @type {[string, () => void | Promise<void>][]} */ ([
      ['a revision', r.round],
      ['reviewers’ comments', r.comment],
    ])) {
      await control.focus();
      await act();
      await synced(page, room.app);
      await expect.soft(control, `${name} keeps focus over ${what}`).toBeFocused();
    }
});

test('focus on a line’s comment button follows that line when a revision inserts lines above it', async ({ page }) => {
  // Revision 7 inserts three paragraphs near the top, moving paragraph 40 down six lines.
  const r = await room.open(page, 'Focus follows its line', { revisions: 6 });
  await expect(viewRadio(r.block, 'Changes')).toHaveAttribute('aria-checked', 'true');
  await r.block.locator(`.g-mark[data-line="${lineOf(6, 40)}"]`).focus();
  await r.round();
  await synced(page, room.app);
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 7');
  await expect(r.block.locator(`.g-mark[data-line="${lineOf(7, 40)}"]`), 'paragraph 40’s button, on its new line').toBeFocused();
});

test('focus on a line’s comment button that a revision deletes goes to no other line', async ({ page }) => {
  const r = await room.open(page, 'Focus on a deleted line', { revisions: 6 });
  await r.block.locator(`.g-mark[data-line="${lineOf(6, 40)}"]`).focus();
  const without40 = draftAt(6)
    .split('\n')
    .filter((t) => !t.startsWith('Paragraph 40 '))
    .join('\n');
  r.reviseTo(without40, draftAt(6));
  await synced(page, room.app);
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 7');
  await expect(r.block.locator('.g-mark:focus'), 'Enter would comment on other text').toHaveCount(0);
});

test('a revision that deletes the text an open comment box quotes keeps the box, and says its text changed', async ({ page }) => {
  const r = await room.open(page, 'Quote gone', { revisions: 10 });
  await typing(page, r, 'schema43');
  const gone = draftAt(10)
    .split('\n')
    .filter((t) => !t.startsWith('Paragraph 43 '))
    .join('\n');
  r.reviseTo(gone, draftAt(10));
  await synced(page, room.app);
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
  const reading = await readingAt(r, 25);
  await settled(page);
  const at = await topOf(reading);
  await r.round();
  await synced(page, room.app);
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 7');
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
  const reading = await readingAt(r, 25);
  r.comment();
  await synced(page, room.app);
  await page.mouse.move(640, 450);
  const before = await topOf(reading);
  await page.mouse.wheel(0, 120);
  const at = await moved(page, r.block, reading, before);
  await growAbove(r.block);
  await settled(page);
  // The transcript keeps what’s under the pointer as the block grows; the review’s own hold, ended by the wheel,
  // doesn’t pull the view back to where it was before the person scrolled.
  expect(Math.abs((await topOf(reading)) - at), 'the view stays where the person scrolled it').toBeLessThan(2);
});
// Found in the integrator’s review of #2224: the hold ends on a click or a key outside a field too, not only the wheel.
// A click is followed by a scroll by script, as a scrollbar drag’s pointerdown is by its scroll, which fires nothing the
// hold listens for; PageDown scrolls by itself. A hold still running would pull the view back as the block grows.
for (const [how, act] of /** @type {[string, (page: any, at: any) => Promise<void>][]} */ ([
  [
    'a click',
    async (page, at) => {
      // On a paragraph in sight: Playwright’s own click scrolls first to one under the top bar, far enough to bring the
      // diagram near, which then draws.
      const seen = await at.evaluate((x) => {
        const p = [...(x.parentElement?.querySelectorAll(':scope > p') ?? [])].find((e) => e.getBoundingClientRect().top > 100);
        const r = p?.getBoundingClientRect();
        return r ? { x: r.left + 4, y: r.top + 4 } : null;
      });
      await page.mouse.click(seen.x, seen.y);
      await at.evaluate((x) => {
        let el = x.parentElement;
        while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
        (el ?? document.documentElement).scrollBy(0, 120);
      });
    },
  ],
  [
    'a key outside a field',
    async (page) => {
      await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
      await page.keyboard.press('PageDown');
    },
  ],
]))
  test(`after ${how}, the review no longer pulls the view back as the block grows`, async ({ page }) => {
    const r = await room.open(page, `Hold ends on ${how}`, { revisions: 10 });
    const reading = await readingAt(r, 25);
    r.comment();
    await synced(page, room.app);
    const before = await topOf(reading);
    await act(page, reading);
    const at = await moved(page, r.block, reading, before);
    await growAbove(r.block);
    await settled(page);
    expect(Math.abs((await topOf(reading)) - at), 'the view stays where it was moved').toBeLessThan(2);
  });

test('full screen, Changes opens at the first change', async ({ page }) => {
  const r = await room.open(page, 'Changes full screen', { revisions: 10 });
  await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await viewRadio(r.block, 'Lines').click();
  await viewRadio(r.block, 'Changes').click();
  await expect(r.block.locator('.rv-line.add > .tx, .rv-line.del > .tx').first()).toBeInViewport();
});

test('full screen, a revision keeps the paragraph at the top of the review’s view', async ({ page }) => {
  const r = await room.open(page, 'Full screen', { revisions: 10 });
  await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  const reading = await readingAt(r, 25);
  await settled(page);
  const at = await topOf(reading);
  await r.round();
  await synced(page, room.app);
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 11');
  await settled(page);
  expect(Math.abs((await topOf(reading)) - at), 'the paragraph at the top stays there').toBeLessThan(2);
});
