// Once the person has sent what they typed at the end of the conversation, the view follows it again, so what the agent
// says next is in sight (#2217, designs/architecture/reading-place.md, “The rule”): after a form, a review and a reason
// on a permission card, unless they scrolled since, or read above the end before they opened the field. What only saves
// or cancels a draft sends nothing, and moves nothing.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, settled, synced } from './postbox.mjs';
import { drawnNow, openAll, pointOn, staysThrough, update, withReplies } from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @typedef {import('@playwright/test').Page} Page */
/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-fields-sent');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 } });

const DRAFT = Array.from({ length: 60 }, (_v, i) => `Plain ${i} here.`).join('\n\n');
const mode = (/** @type {Page} */ page, /** @type {string} */ is) => expect(page.locator('#main')).toHaveAttribute('data-view-mode', is);
/** The agent says four things, one at a time. @param {Page} page @param {any} r @param {string} [word] */
async function says(page, r, word = 'Answer') {
  for (let i = 0; i < 4; i++) {
    arrange.post(room.app.rt, r.where, { kind: 'agent', text: `${word} ${i}. ${'words '.repeat(60)}` });
    await synced(page, room.app);
    await settled(page);
  }
  await frames(page);
}
const newest = (/** @type {Page} */ page, word = 'Answer') => page.locator('#main').getByText(`${word} 3.`);
async function toEnd(/** @type {Page} */ page) {
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => document.documentElement.scrollTo(0, document.documentElement.scrollHeight));
    await settled(page);
  }
  await mode(page, 'following');
}

/** A review at the end with a thread on its last line, followed. @param {Page} page @param {string} title */
async function review(page, title) {
  const r = await room.open(page, title, { content: DRAFT });
  expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'comment', comments: [{ line: 119, text: 'Say why.' }] })).ok).toBe(true);
  await drawnNow(page, room);
  await toEnd(page);
  await r.block.locator('.rv-one').click();
  await toEnd(page);
  const reply = async () => {
    await r.block.locator('[data-reply]').click();
    await page.keyboard.type('Because.');
  };
  return { ...r, reply, submit: r.block.getByRole('button', { name: 'Submit review', exact: true }) };
}

for (const [kind, words] of [
  ['text', 'Since'],
  ['number', '4'],
  ['date', '2026-12-13'],
])
  test(`a form’s ${kind} typed in and sent: the view follows the agent’s answer`, async ({ page }) => {
    const r = await room.open(page, `A form, ${kind}`, { content: DRAFT });
    const block = { id: 'form', type: 'form', version: 1, title: 'A form', fallback: 'A form', fields: [{ id: 'why', kind, label: 'Why?' }] };
    expect(r.tools('author').show_block({ block }).ok).toBe(true);
    await drawnNow(page, room);
    await toEnd(page);
    const field = page.getByLabel('Why?');
    await field.click();
    await field.fill(words);
    await mode(page, 'reading');
    await page.getByRole('button', { name: 'Send form' }).click();
    await drawnNow(page, room);
    await says(page, r);
    await mode(page, 'following');
    await expect(newest(page)).toBeInViewport();
  });

for (const how of ['a click', 'Enter', 'Space'])
  test(`a reply typed in a review, saved, and sent with Submit review by ${how}: the view follows the agent’s answer`, async ({ page }) => {
    const r = await review(page, `A review, ${how}`);
    await r.reply();
    // What arrives meanwhile waits below.
    await says(page, r, 'Meanwhile');
    await page.keyboard.press('Control+Enter');
    await drawnNow(page, room);
    await mode(page, 'reading');
    if (how === 'a click') await r.submit.click();
    else {
      await r.submit.focus();
      await page.keyboard.press(how);
    }
    await drawnNow(page, room);
    await says(page, r);
    await mode(page, 'following');
    await expect(newest(page)).toBeInViewport();
  });

for (const [what, key] of [
  ['saved', 'Control+Enter'],
  ['canceled', 'Escape'],
])
  test(`a draft comment ${what}, with messages below it, moves nothing: the person reads on in the review`, async ({ page }) => {
    const r = await review(page, `A draft ${what}`);
    await r.reply();
    await says(page, r, 'Meanwhile');
    const comment = r.block.locator('[data-said]').first();
    const top = () => comment.evaluate((n) => n.getBoundingClientRect().top);
    const was = await top();
    await page.keyboard.press(key);
    await drawnNow(page, room);
    await says(page, r);
    await mode(page, 'reading');
    expect(Math.abs((await top()) - was)).toBeLessThan(2);
  });

test('a draft canceled at the end, with nothing below it: the comment read there stays where it is as replies come above it', async ({ page }) => {
  test.setTimeout(60_000); // at a sixth of the speed it passed in up to 27 s on CI, and ran out of 30
  // Slowed, the page is drawn shorter, without the box, before the replies come.
  await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 6 });
  const r = await review(page, 'Canceled at the end');
  expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'comment', comments: [{ line: 117, text: 'And this?' }] })).ok).toBe(true);
  await drawnNow(page, room);
  await openAll(r.block);
  await toEnd(page);
  const [below, above] = r.itemOf().block.threads;
  await r.block.locator(`[data-reply="${below.id}"]`).click();
  await page.keyboard.type('Because.');
  await page.keyboard.press('Escape');
  await drawnNow(page, room);
  await mode(page, 'reading');
  const comment = r.block.locator(`[data-said="${below.id}:0"]`);
  await pointOn(comment);
  await staysThrough(room, comment, 'the comment', () =>
    update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => (t.id === above.id ? withReplies(t, 2) : t)) }),
  );
});

for (const when of ['before they opened it', 'since they typed'])
  test(`a person who scrolled up ${when} stays where they are as they send it`, async ({ page }) => {
    const r = await review(page, `Scrolled up ${when}`);
    const up = async () => {
      await page.mouse.move(700, 300);
      // With Submit still in sight: going down to it would be going back to the end.
      await page.mouse.wheel(0, -30);
      await settled(page);
      await frames(page);
      await mode(page, 'reading');
    };
    if (when.startsWith('before')) await up();
    await r.reply();
    if (when.startsWith('since')) await up();
    await page.keyboard.press('Control+Enter');
    await drawnNow(page, room);
    await r.submit.click();
    await drawnNow(page, room);
    await says(page, r);
    await mode(page, 'reading');
    await expect(newest(page)).not.toBeInViewport();
  });

test('a field the browser scrolls up to as it opens, at the end: sent, the view follows the agent’s answer', async ({ page }) => {
  // A redraw around the field can leave it above where it was, and the browser then scrolls up to it, in the same task.
  const r = await review(page, 'Scrolled up to');
  // After it, so the newest message is out of sight from there.
  for (const n of [1, 2]) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `One more thing, ${n}.` });
  await drawnNow(page, room);
  await toEnd(page);
  await page.evaluate(() => addEventListener('focusin', (e) => e.target instanceof HTMLTextAreaElement && scrollBy(0, -200), true));
  await r.block.locator('[data-reply]').click();
  await drawnNow(page, room);
  await page.keyboard.type('Because.');
  await mode(page, 'reading');
  await page.keyboard.press('Control+Enter');
  await drawnNow(page, room);
  await r.submit.evaluate((n) => n.focus({ preventScroll: true }));
  await page.keyboard.press('Enter');
  await drawnNow(page, room);
  await says(page, r);
  await mode(page, 'following');
  await expect(newest(page)).toBeInViewport();
});

test('once sent, it’s over: a person taken elsewhere by a link stays there as they answer something else', async ({ page }) => {
  const r = await room.open(page, 'Sent, then a link', { content: DRAFT });
  const author = r.tools('author');
  const choice = {
    id: 'pick',
    type: 'choice',
    version: 1,
    title: 'Pick',
    fallback: 'Pick',
    prompt: 'Which?',
    options: ['One', 'Two'].map((label) => ({ id: label, label })),
  };
  expect(author.show_block({ block: choice }).ok).toBe(true);
  await says(page, r, 'Between');
  const form = { id: 'form', type: 'form', version: 1, title: 'A form', fallback: 'A form', fields: [{ id: 'why', kind: 'text', label: 'Why?' }] };
  expect(author.show_block({ block: form }).ok).toBe(true);
  await drawnNow(page, room);
  await toEnd(page);
  await page.getByLabel('Why?').click();
  await page.keyboard.type('Since');
  await page.getByRole('button', { name: 'Send form' }).click();
  await drawnNow(page, room);
  await mode(page, 'following');
  // As a link to it does (view-jump.mjs).
  const pick = page.locator('[data-block-item]', { hasText: 'Which?' });
  await pick.evaluate(async (n) => (await import(String('/app/js/view-jump.mjs'))).jumpTo(n));
  await mode(page, 'reading');
  await pick.getByRole('radio', { name: 'One' }).click();
  await pick.getByRole('button', { name: /^(Send|Answer|Confirm|Choose)/ }).click();
  await drawnNow(page, room);
  await says(page, r);
  await mode(page, 'reading');
});
