// What a person uses in a review is found again as that same thing, never as another that reads the same (#2217,
// designs/architecture/reading-place.md, “What marks one thing”): one of several draft comments, Reply in one of two
// threads on a line, a button beside a selection, a removed line. Found as another, the view goes to it, and a second
// press of the button lands there.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { reviewIn } from '../review-item.mjs';
import { failOnPageErrors, frames, settled } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { away, drawnNow, openReading, replyIn, reviseAbove, scrollTo, staysThrough, toMiddle, update, withReplies } from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-reading-controls');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Locator} Locator */
const PLAIN = Array.from({ length: 80 }, (_v, i) => `Plain paragraph ${i}.`).join('\n\n');
const goFull = (/** @type {any} */ r) => r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
const mark = (/** @type {any} */ r, /** @type {number} */ line) => r.block.locator(`.g-mark[data-line="${line}"]`);
/** The critic comments on lines. @param {any} r @param {number[]} lines */
const comments = async (r, lines) =>
  expect(
    (await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'comment', comments: lines.map((line) => ({ line, text: 'Say why.' })) })).ok,
  ).toBe(true);
/** The person adds the text in the box that’s open as a draft comment. @param {any} r @param {string} text */
async function add(r, text) {
  const page = r.block.page();
  await r.block.locator('textarea[data-new-comment]').fill(text);
  await page.keyboard.press('Control+Enter');
  await settled(page);
}
/** A press of the mouse at the middle of a control, where it is: the mouse stays there. @param {Locator} el */
async function press(el) {
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await el.boundingBox());
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await el.page().mouse.click(at.x, at.y);
  return () => el.page().evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label') ?? '', at);
}

test('a draft comment deleted leaves the view where it is, with another far below, and no other Delete under the mouse', async ({ page }) => {
  const r = await room.open(page, 'Two drafts', { content: PLAIN });
  await viewRadio(r.block, 'Lines').click();
  for (const line of [21, 101]) {
    await mark(r, line).click();
    await add(r, `About line ${line}`);
  }
  const remove = r.block.getByRole('button', { name: 'Delete your comment on line 21' });
  await scrollTo(remove, 400);
  let under = async () => '';
  await staysThrough(room, mark(r, 19), 'the line above', async () => {
    under = await press(remove);
  });
  expect(await under()).not.toMatch(/Delete/);
  await expect(r.block.getByText('About line 101')).toHaveCount(1);
});

test('of two draft comments on one line, the second deleted leaves the view where it is', async ({ page }) => {
  const r = await room.open(page, 'Two on a line', { content: PLAIN });
  await viewRadio(r.block, 'Lines').click();
  for (const text of ['First\n\nwith\n\nfour\n\nparagraphs', 'Second']) {
    await mark(r, 81).click();
    await add(r, text);
  }
  const remove = r.block.getByRole('button', { name: 'Delete your comment on line 81' }).nth(1);
  await scrollTo(remove, 400);
  await staysThrough(room, mark(r, 79), 'the line above', () => press(remove));
  await expect(r.block.getByText('Second')).toHaveCount(0);
});

/**
 * A review in Lines with an open thread of 31 comments on a line, and messages after the review, so the view is short
 * of the conversation’s end, which it would follow. last is its newest comment.
 * @param {import('@playwright/test').Page} page @param {string} title @param {number} line @param {boolean} [full]
 */
async function longThread(page, title, line, full = false) {
  const r = await room.open(page, title, { content: PLAIN });
  if (full) await goFull(r);
  await viewRadio(r.block, 'Lines').click();
  await comments(r, [line]);
  await update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => withReplies(t, 30)) });
  if (!full) for (let i = 0; i < 12; i++) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `Below ${i}. ${'words '.repeat(60)}` });
  await drawnNow(page, room);
  const { id } = r.itemOf().block.threads[0];
  await r.block.locator(`[data-part="thread:${id}"]`).click();
  await r.block.locator(`[data-part="more:${id}"]`).click();
  return { ...r, id, last: r.block.locator(`[data-said="${id}:30"]`) };
}

for (const what of ['Edit', 'Delete']) {
  test(`${what} on the second of two draft replies at the end of a thread longer than the view leaves the view where it is`, async ({ page }) => {
    const r = await longThread(page, `${what} a second reply`, 159);
    for (const text of ['Draft one', 'Draft two']) {
      await r.block.locator(`[data-reply="${r.id}"]`).click();
      await add(r, text);
    }
    const button = r.block.getByRole('button', { name: new RegExp(`^${what} your comment`) }).nth(1);
    await scrollTo(button, 400);
    await staysThrough(room, r.last, 'the last reply sent', () => press(button));
  });

  for (const full of [false, true])
    test(`${full ? 'full screen' : 'in the conversation'}, ${what} on a draft comment under a thread longer than the view leaves the view where it is`, async ({
      page,
    }) => {
      // Full screen, not at the very end, where the page ends sooner without the comment, and Edit’s box needs room.
      const line = full ? 101 : 159;
      const r = await longThread(page, `${what} under a thread${full ? ', full' : ''}`, line, full);
      await mark(r, line).click();
      await add(r, 'My own');
      const button = r.block.getByRole('button', { name: `${what} your comment on line ${line}` });
      await scrollTo(button, 450);
      await frames(page);
      await staysThrough(room, r.last, 'the last reply sent', () => press(button));
    });
}

for (const full of [false, true])
  test(`${full ? 'full screen' : 'in the conversation'}, Add draft reply stays under the mouse as replies land in its thread`, async ({ page }) => {
    const r = await longThread(page, `To Add${full ? ', full' : ''}`, 81, full);
    await r.block.locator(`[data-reply="${r.id}"]`).click();
    await page.keyboard.type('Half');
    const button = r.block.getByRole('button', { name: 'Add draft reply' });
    await scrollTo(button, 450);
    await button.hover();
    await frames(page);
    await staysThrough(room, button, 'the button', () => replyIn(r, () => true));
  });

test('of two threads by one reviewer on a line, Reply in the first opens its box where it was', async ({ page }) => {
  const r = await room.open(page, 'Two threads on a line', { content: PLAIN });
  await comments(r, [81, 81]);
  await update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => withReplies(t, 2)) });
  await drawnNow(page, room);
  const ids = r.itemOf().block.threads.map((/** @type {any} */ t) => t.id);
  for (const id of ids) await r.block.locator(`[data-part="thread:${id}"]`).click();
  const reply = r.block.locator(`[data-reply="${ids[0]}"]`);
  await scrollTo(reply, 500);
  await staysThrough(room, r.block.locator(`[data-part="thread:${ids[0]}"]`), 'its line', () => press(reply));
  await expect(r.block.locator('textarea[data-new-comment]')).toBeInViewport();
});

for (const where of /** @type {import('./review-reading.mjs').Place[]} */ (['in the conversation', 'full screen']))
  test(`${where}, Reply stays under the mouse as a revision moves another thread onto the line its thread was on`, async ({ page }) => {
    const r = await openReading(page, room, `Lines shift, ${where}`, where, 'Preview', { replies: 0 });
    const onLines = r.itemOf().block.threads.filter((/** @type {any} */ t) => typeof t.quote !== 'string');
    // Twelve lines go in above (reviseAbove): the thread 12 lines before this one takes its name.
    const before = new Set(onLines.map((/** @type {any} */ t) => t.line + 12));
    const thread = onLines.find((/** @type {any} */ t) => t.line > 60 && before.has(t.line)) ?? onLines.at(-3);
    const reply = r.block.locator(`[data-reply="${thread.id}"]`);
    await scrollTo(reply, 400);
    await reply.hover();
    await frames(page);
    await staysThrough(room, reply, 'Reply', () => reviseAbove(r));
  });

for (const full of [false, true]) {
  const where = full ? 'full screen' : 'in the conversation';
  /** A paragraph selected with the mouse, below an open thread, and the mouse moved onto Comment. @param {import('@playwright/test').Page} page @param {string} title @param {(block: Locator) => Promise<void>} [first] */
  const selected = async (page, title, first = async () => {}) => {
    const r = await room.open(page, `${title}, ${where}`, { content: PLAIN });
    if (full) await goFull(r);
    await viewRadio(r.block, 'Preview').click();
    await comments(r, [41]);
    await drawnNow(page, room);
    await r.block.locator('.rv-one').click();
    await first(r.block);
    const text = r.block.getByText('Plain paragraph 45.', { exact: true });
    await scrollTo(text, 450);
    const at = /** @type {{ x: number, y: number }} */ (await text.boundingBox());
    await page.mouse.move(at.x + 1, at.y + 8);
    await page.mouse.down();
    await page.mouse.move(at.x + 60, at.y + 8, { steps: 4 });
    await page.mouse.up();
    const button = r.block.locator('.rv-sel');
    await expect(button).toBeVisible();
    await button.hover();
    await frames(page);
    return { ...r, text, button };
  };

  test(`${where}, with the mouse on a selection’s Comment button, the text selected stays as replies land above`, async ({ page }) => {
    const r = await selected(page, 'To Comment');
    await staysThrough(room, r.text, 'the text', () => replyIn(r, () => true));
  });

  test(`${where}, a selection’s Comment button pressed with a comment box open above leaves the text selected where it is`, async ({ page }) => {
    const r = await selected(page, 'Box above', async (block) => {
      await block.locator('[data-reply]').click();
      await page.keyboard.type('x');
    });
    await staysThrough(room, r.text, 'the text', () => press(r.button));
    await expect(r.block.locator('textarea[data-new-comment]')).toHaveCount(1);
  });

  test(`${where}, a selection’s Comment button that goes from under the mouse leaves the view where it is`, async ({ page }) => {
    const r = await selected(page, 'Comment goes');
    const at = /** @type {{ x: number, y: number }} */ (await r.button.boundingBox());
    await staysThrough(room, r.text, 'the text', async () => {
      await page.keyboard.press('ControlOrMeta+a');
      await expect(r.button).toBeHidden();
      await page.mouse.move(at.x + 40, at.y + 40, { steps: 2 });
    });
  });

  test(`${where}, in Changes, a removed line read among many stays as a comment lands elsewhere`, async ({ page }) => {
    const kept = PLAIN.split('\n\n');
    const gone = Array.from({ length: 90 }, (_v, i) => `Old paragraph ${i} going away.`);
    const before = [...kept.slice(0, 20), ...gone, ...kept.slice(20)].join('\n\n');
    const r = await room.open(page, `Removed lines, ${where}`, { content: before });
    await r.reviseTo(PLAIN, before);
    await drawnNow(page, room);
    if (full) await goFull(r);
    await viewRadio(r.block, 'Changes').click();
    await settled(page);
    await away(page);
    const line = r.block.locator('.rv-line.del > .tx').filter({ hasText: 'Old paragraph 50 going' });
    await toMiddle(line);
    for (const n of [1, 2]) await staysThrough(room, line, `comment ${n}`, () => comments(r, [159]));
    await staysThrough(room, line, 'comments above it', () => comments(r, [3, 5]));
    await staysThrough(room, line, 'another revision', () => r.reviseTo(`New first.\n\n${PLAIN}`, PLAIN));
  });
}

test('the reply read stays as its line is revised away with the person’s unsent reply in the thread', async ({ page }) => {
  const r = await openReading(page, room, 'Old text quoted', 'in the conversation', 'Preview');
  await r.block.locator(`[data-reply="${r.long}"]`).click();
  await page.keyboard.type('Half');
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  await away(page);
  await toMiddle(r.said(20));
  await staysThrough(room, r.said(20), 'the reply', async () => {
    const was = r.itemOf().block.content;
    await update(r, { content: was.replace(/Paragraph 31 .*/, 'A new sentence here.'), previous: was });
  });
  await expect(r.block.locator(`[data-thread="${r.long}"]`)).toContainText('Its text changed');
});

for (const full of [false, true])
  for (const long of [false, true])
    test(`${full ? 'full screen' : 'in the conversation'}, ${long ? 'a thread longer than the view' : 'a thread'} the person goes to from the controls stays as replies land in it`, async ({
      page,
    }) => {
      const r = await room.open(page, `Goes to it${long ? ', long' : ''}${full ? ', full' : ''}`, { content: PLAIN });
      if (full) await goFull(r);
      await comments(r, [81]);
      const words = long ? ['long words here '.repeat(240), 'and more words '.repeat(240)] : ['Because.'];
      await update(r, {
        threads: r
          .itemOf()
          .block.threads.map((/** @type {any} */ t) => ({ ...t, comments: [...t.comments, ...words.map((text) => ({ author: '@author', text }))] })),
      });
      if (!full) for (let i = 0; i < 12; i++) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `Below ${i}. ${'words '.repeat(60)}` });
      await drawnNow(page, room);
      await r.block.locator('.rv-waiting').click();
      // The menu goes from under the mouse, which then rests on what’s there.
      await page.getByRole('menuitem').filter({ hasText: 'critic' }).click();
      const line = r.block.locator('.rv-one');
      await expect(line).toHaveAttribute('aria-expanded', 'true');
      await expect(line).toBeInViewport();
      await settled(page);
      for (const n of [1, 2]) await staysThrough(room, line, `replies, ${n}`, () => replyIn(r, () => true));
    });

test('in a review of an app, its comment button stays under the mouse as replies land above it', async ({ page }) => {
  const r = await room.open(page, 'App review', { content: PLAIN });
  const author = r.tools('author');
  const app = { id: `app-${r.thread.id}`, title: 'Small', code: '<main style="height:160px">Small</main>', permissions: [] };
  author.show_app(app);
  await expect.poll(() => room.app.rt.store.state.apps[app.id]?.check.status, { timeout: 15_000 }).toMatch(/^(passed|note)$/);
  const block = { id: `rv-${app.id}`, type: 'review', version: 1, title: 'The app', fallback: 'The app', format: 'app', appId: app.id };
  expect(author.show_block({ block }).ok).toBe(true);
  const said = await r.tools('critic').review_block({ blockId: block.id, verdict: 'comment', comments: [{ anchor: 'the whole app', text: 'Say why.' }] });
  expect(said.ok, said.message).toBe(true);
  for (let i = 0; i < 12; i++) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `Below ${i}. ${'words '.repeat(60)}` });
  await drawnNow(page, room);
  const itemOf = () => reviewIn(room.app.rt, r.where, block.id);
  const review = page.locator(`[data-block-item="${itemOf().id}"]`);
  await review.locator('.rv-one').click();
  const button = review.getByRole('button', { name: 'Comment on the whole app' });
  await scrollTo(button, 550);
  await button.hover();
  await frames(page);
  await staysThrough(room, button, 'the button', async () => {
    const threads = itemOf().block.threads.map((/** @type {any} */ t) => withReplies(t, 2));
    expect((await author.update_block({ block: { ...block, threads } })).ok).toBe(true);
  });
});
