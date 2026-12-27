// A field the person opens in a review shows whole, its buttons too, and goes on showing while agents work (#2217,
// designs/architecture/reading-place.md): at the end of the conversation, which opening it stops the view following, and
// full screen, where the review’s header and controls stick to the edges over it. However it’s opened, in each place.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, settled, synced } from './postbox.mjs';
import { select, viewRadio } from './review.mjs';
import { away, drawnNow, openAll, PLACES, topOf, update, withReplies } from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @typedef {import('./review-reading.mjs').Place} Place */
/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {import('@playwright/test').Locator} Locator */
/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-fields');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const LAST = 59;
const DRAFT = ['# Plan', ...Array.from({ length: LAST + 1 }, (_v, i) => `Plain ${i} has the word${i} in it.`)].join('\n\n');
/** The line paragraph i is on. @param {number} i */
const lineOf = (i) => 3 + 2 * i;

/**
 * How far el, with the buttons of its comment box, is from what’s over the view’s top, and from what’s over its bottom,
 * in px, less than nothing when it’s covered: the review’s header and controls full screen, else the top bar or the panel’s edge, and
 * the message box. @param {Locator} el
 */
const roomAround = (el) =>
  el.evaluate((n) => {
    const rect = (/** @type {Element | null | undefined} */ e) => /** @type {Element} */ (e).getBoundingClientRect();
    const over = () => {
      const full = n.closest('.rv-full');
      if (full) return [rect(full.querySelector(':scope > .block-head')).bottom, full.querySelector(':scope > .review-bar')];
      const panel = n.closest('.sp-body');
      if (panel) return [rect(panel).top, panel.querySelector('.sp-foot .composer .col')];
      return [rect(document.querySelector('header.topbar')).bottom, document.getElementById('composer-input')?.closest('.col')];
    };
    const [top, under] = /** @type {[number, Element]} */ (over());
    const bottom = rect(under).top;
    const r = rect(n.closest('.reply') ?? n);
    return [r.top - top, bottom - r.bottom];
  });
/** The field with focus shows whole. @param {Page} page @param {string} when */
async function showsWhole(page, when) {
  const field = page.locator('.transcript :is(textarea, input):focus');
  await expect.soft(field, `${when}: focus is in it`).toHaveCount(1);
  expect.soft(Math.min(...(await roomAround(field))), `${when}: the room around it`).toBeGreaterThanOrEqual(0);
}
/** Six messages, one at a time. @param {Page} page @param {string} threadId */
async function messages(page, threadId) {
  for (let i = 0; i < 6; i++) {
    arrange.post(room.app.rt, threadId, { kind: 'agent', text: `Note ${i}. ${'words '.repeat(60)}` });
    await synced(page, room.app);
    await settled(page);
  }
  await frames(page);
}
/** To the end of what scrolls, or its start. @param {Page} page @param {boolean} end */
async function scrollToEdge(page, end) {
  // A panel that has just opened goes to its review’s top a frame later (side-open.mjs).
  await settled(page);
  await frames(page);
  // More than once: what comes into view draws at its real size.
  for (let i = 0; i < 3; i++) {
    await page.evaluate((toEnd) => {
      const boxes = [document.querySelector('.rv-full') ?? document.scrollingElement, document.querySelector('.sp-body')];
      for (const box of boxes) box?.scrollTo(0, toEnd ? box.scrollHeight : 0);
    }, end);
    await settled(page);
  }
}

/** Each way a field opens in a review. @type {Record<string, (r: any, line: number) => Locator>} */
const WAYS = {
  'a line’s number': (r, line) => r.block.locator(`.g-mark[data-line="${line}"]`),
  Reply: (r, line) =>
    r.block.locator(`[data-reply="${r.itemOf().block.threads.findLast((/** @type {any} */ t) => t.line === line && t.comments[0].author === '@critic').id}"]`),
  'Edit on a draft comment': (r) => r.block.getByRole('button', { name: /^Edit your comment/ }),
  'Edit on a sent comment': (r) => r.block.getByRole('button', { name: /^Edit your sent comment/ }),
  'a selection’s Comment': (r) => r.block.locator('.rv-sel'),
};
/**
 * A review whose paragraph i has two threads open, and what it takes for way to be there, with its control in sight at
 * the edge it comes in at. @param {Page} page @param {Place} where @param {string} way @param {number} i @param {string} title
 */
async function ready(page, where, way, i, title) {
  const { width, topic, full } = PLACES[where];
  await page.setViewportSize({ width, height: 900 });
  const r = await room.open(page, title, { topic, content: DRAFT });
  const line = lineOf(i);
  const comments = [1, line, line].map((at) => ({ line: at, text: 'Say why.' }));
  expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'comment', comments })).ok).toBe(true);
  await viewRadio(r.block, 'Lines').click();
  if (way.startsWith('Edit')) {
    await WAYS['a line’s number'](r, line).click();
    await page.keyboard.type('Mine.');
    await page.keyboard.press('Control+Enter');
    if (way.includes('sent')) await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
    await drawnNow(page, room);
  }
  if (way.startsWith('a selection')) await viewRadio(r.block, 'Preview').click();
  if (full) await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await drawnNow(page, room);
  await openAll(r.block);
  await away(page);
  await scrollToEdge(page, i === LAST);
  if (way.startsWith('a selection')) await select(r.block, `word${i}`);
  const control = WAYS[way](r, line);
  const [above, below] = await roomAround(control);
  const by = below < 4 ? 4 - below : Math.min(above - 4, 0);
  await control.evaluate((n, px) => (n.closest('.rv-full') ?? n.closest('.sp-body') ?? document.documentElement).scrollBy(0, px), by);
  await settled(page);
  await frames(page);
  return { ...r, line, control };
}

/** Each case: where, how, the paragraph, and by mouse or key. @type {[Place, string, number, string][]} */
const CASES = /** @type {Place[]} */ (Object.keys(PLACES)).flatMap((where) => [
  ...Object.keys(WAYS).map((way) => /** @type {[Place, string, number, string]} */ ([where, way, LAST, 'mouse'])),
  [where, 'Reply', LAST, 'key'],
  [where, 'Reply', 0, 'mouse'],
]);
for (const [where, way, i, by] of CASES)
  test(`${where}, the field ${way} opens on the ${i ? 'last' : 'first'} line by ${by} shows whole, and goes on through messages, replies and a revision`, async ({
    page,
  }) => {
    const r = await ready(page, where, way, i, `${way}, ${i}, ${by}, ${where}`);
    if (by === 'key') {
      await r.control.focus();
      await page.keyboard.press('Enter');
    } else {
      const at = /** @type {{ x: number, y: number, height: number }} */ (await r.control.boundingBox());
      await page.mouse.click(at.x + 8, at.y + at.height / 2);
    }
    await settled(page);
    await frames(page);
    await showsWhole(page, 'opened');
    await page.keyboard.type('Half');
    await messages(page, r.where);
    await showsWhole(page, 'after six messages');
    await update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => withReplies(t, 2)) });
    await drawnNow(page, room);
    await showsWhole(page, 'after two replies in every thread');
    const was = r.itemOf().block.content;
    await update(r, { content: was.replace('# Plan', '# Plan\n\nPut in.'), previous: was });
    await drawnNow(page, room);
    await showsWhole(page, 'after a revision');
  });

for (const where of /** @type {Place[]} */ (['in the conversation', 'in a topic thread']))
  for (const way of ['a line’s number', 'Reply'])
    for (const up of [0, 40])
      test(`${where}, the field ${way} opens ${up ? 'just above' : 'at'} the end, stays through replies above it, and then messages`, async ({ page }) => {
        const r = await ready(page, where, way, LAST, `${way}, ${up} up, ${where}`);
        if (up) {
          const at = /** @type {{ x: number, y: number }} */ (await r.control.boundingBox());
          await page.mouse.move(at.x + 80, at.y - 60);
          await page.mouse.wheel(0, -up);
          await settled(page);
        }
        await r.control.click();
        // Just above it, opened and not typed in yet: the scroll that shows the field can reach the end by itself.
        if (!up) await page.keyboard.type('Half');
        await settled(page);
        await frames(page);
        for (const n of [1, 2]) {
          const was = await topOf(page.locator('.transcript textarea:focus'));
          await update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => withReplies(t, 4)) });
          await drawnNow(page, room);
          expect.soft(Math.abs((await topOf(page.locator('.transcript textarea:focus'))) - was), `replies, ${n}: how far it moved`).toBeLessThan(2);
        }
        await messages(page, r.where);
        await showsWhole(page, 'after six messages');
      });

for (const up of [10, 40, 80])
  test(`a field opened ${up} px above the end, and not typed in yet, isn’t taken away by the messages that arrive`, async ({ page }) => {
    const r = await ready(page, 'in the conversation', 'a line’s number', LAST, `Not typed in, ${up}`);
    await page.mouse.move(700, 300);
    await page.mouse.wheel(0, -up);
    await settled(page);
    await r.control.click();
    await messages(page, r.where);
    await showsWhole(page, 'after six messages');
  });

test('a field beside messages the browser hasn’t drawn yet stays as replies land above it', async ({ page }) => {
  const r = await ready(page, 'in the conversation', 'Reply', LAST, 'Beside undrawn');
  await page.evaluate(() => window.scrollTo(0, 0));
  await settled(page);
  // They arrive below what shows, so none is drawn, and a revision moves the review past them.
  await messages(page, r.where);
  const was = r.itemOf().block.content;
  await update(r, { content: was.replace('# Plan', '# Plan\n\nPut in.'), previous: was });
  await drawnNow(page, room);
  await scrollToEdge(page, true);
  await r.block.locator(`[data-reply="${r.itemOf().block.threads.at(-1).id}"]`).click();
  await page.keyboard.type('Half');
  await settled(page);
  for (const n of [1, 2]) {
    const top = await topOf(page.locator('.transcript textarea:focus'));
    await update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => withReplies(t, 4)) });
    await drawnNow(page, room);
    expect.soft(Math.abs((await topOf(page.locator('.transcript textarea:focus'))) - top), `replies, ${n}: how far it moved`).toBeLessThan(2);
  }
});

for (const where of /** @type {Place[]} */ (['in the conversation', 'in a topic thread at 375 px']))
  test(`${where}, a field that’s below the window as it takes focus, as while what’s above it draws, is brought whole into view`, async ({ page }) => {
    const r = await ready(page, where, 'a line’s number', LAST, `Below the window, ${where}`);
    await r.control.click();
    await page.keyboard.type('Half');
    await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
    const field = r.block.locator('textarea[data-new-comment]');
    await field.evaluate((n) => (n.closest('.sp-body') ?? document.documentElement).scrollBy(0, n.getBoundingClientRect().top - innerHeight - 100));
    await settled(page);
    // Where the browser’s own scroll to it has been and gone, by then.
    await field.evaluate((n) => n.focus({ preventScroll: true }));
    await settled(page);
    await frames(page);
    await showsWhole(page, 'with focus');
  });

test('a person who goes back to the end with a field open follows it, through a reply in the review too, until they type', async ({ page }) => {
  const r = await ready(page, 'in the conversation', 'Reply', LAST, 'Back to the end');
  const transcript = page.locator('#main');
  await expect(transcript).toHaveAttribute('data-view-mode', 'following');
  await r.control.click();
  await expect(transcript).toHaveAttribute('data-view-mode', 'reading');
  await page.mouse.move(700, 300);
  const toEnd = async () => {
    await page.mouse.wheel(0, -60);
    await settled(page);
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 300);
    await expect(transcript).toHaveAttribute('data-view-mode', 'following');
    await settled(page);
  };
  await toEnd();
  // Drawn again for it, the field gets its focus back, which isn’t the person opening it.
  await update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => withReplies(t, 1)) });
  await drawnNow(page, room);
  await expect(page.locator('.transcript textarea:focus')).toHaveCount(1);
  await expect(transcript, 'still, after a reply').toHaveAttribute('data-view-mode', 'following');
  await showsWhole(page, 'at the end');
  await page.keyboard.type('Half');
  await expect(transcript, 'typing').toHaveAttribute('data-view-mode', 'reading');
  await messages(page, r.where);
  await showsWhole(page, 'after six messages');
});

test('writing in the message box goes on following the end, in the conversation and in a thread’s panel', async ({ page }) => {
  for (const [topic, box] of /** @type {[boolean, string][]} */ ([
    [false, '#composer-input'],
    [true, '#side-input'],
  ])) {
    // A page already open may not have heard of the next conversation yet, with the server’s events late.
    await page.goto('about:blank');
    const r = await room.open(page, `Writes a message${topic ? ', topic' : ''}`, { topic, content: DRAFT });
    await scrollToEdge(page, true);
    const transcript = page.locator('.transcript', { has: r.block });
    await expect(transcript).toHaveAttribute('data-view-mode', 'following');
    await page.locator(box).click();
    await page.keyboard.type('Half a message');
    await messages(page, r.where);
    await expect(transcript).toHaveAttribute('data-view-mode', 'following');
    await expect(transcript.getByText('Note 5.')).toBeInViewport();
  }
});

test('a form’s field, and the box of a comment on an app, at the end of the conversation stay in sight as messages arrive', async ({ page }) => {
  const r = await room.open(page, 'A form and an app', { content: 'One.' });
  const author = r.tools('author');
  const fields = [{ id: 'why', kind: 'text', label: 'Why?' }];
  expect(author.show_block({ block: { id: 'form', type: 'form', version: 1, title: 'A form', fallback: 'A form', fields } }).ok).toBe(true);
  await drawnNow(page, room);
  await scrollToEdge(page, true);
  await page.getByRole('textbox', { name: 'Why?' }).click();
  await page.keyboard.type('Half');
  await messages(page, r.where);
  await showsWhole(page, 'the form’s, after six messages');
  const app = { id: `app-${r.thread.id}`, title: 'Small', code: '<main style="height:160px">Small</main>', permissions: [] };
  author.show_app(app);
  await expect.poll(() => room.app.rt.store.state.apps[app.id]?.check.status, { timeout: 15_000 }).toMatch(/^(passed|note)$/);
  expect(
    author.show_block({ block: { id: `rv-${app.id}`, type: 'review', version: 1, title: 'The app', fallback: 'The app', format: 'app', appId: app.id } }).ok,
  ).toBe(true);
  await drawnNow(page, room);
  await scrollToEdge(page, true);
  await page.getByRole('button', { name: 'Comment on the whole app' }).click();
  await page.keyboard.type('Half');
  await messages(page, r.where);
  await showsWhole(page, 'the app’s, after six messages');
});
