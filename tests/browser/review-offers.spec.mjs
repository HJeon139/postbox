// A review’s control works only when its press would change something (#2217, designs/review-experience.md, “What a
// review offers”; the server’s table is tests/review-states.test.mjs): the page dims what wouldn’t, and says why, in every
// state, as the person types, and as an answer lands from another tab.

import { expect, test } from '@playwright/test';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-offers');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const TEXT = 'One.\nTwo.\nThree.';
const verdict = (/** @type {any} */ b, /** @type {string} */ name) => b.getByRole('radio', { name, exact: true });
const submit = (/** @type {any} */ b) => b.getByRole('button', { name: 'Submit review', exact: true });
/** Off: dimmed, still in the tab order, and says why. @param {any} el @param {string | RegExp} why */
async function off(el, why) {
  await expect(el).toHaveAttribute('aria-disabled', 'true');
  await expect(el).toHaveAccessibleDescription(why);
  await expect(el).toHaveAttribute('title', why);
  expect(await el.evaluate((/** @type {HTMLButtonElement} */ n) => n.disabled || n.tabIndex < 0), 'it can have the focus').toBe(false);
}
const on = (/** @type {any} */ el) => expect(el).toHaveAttribute('aria-disabled', 'false');

/** A review in Lines, with what the person has sent on it. */
async function shown(/** @type {any} */ page, /** @type {string} */ title, /** @type {[string, any[]][]} */ sent = []) {
  const r = await room.open(page, title, { content: TEXT });
  for (const [v, comments] of sent) await room.app.rt.act(r.where, r.itemOf().id, 'submit', { verdict: v, comments });
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  const type = async (/** @type {string} */ words, line = 3) => {
    await r.block.getByRole('button', { name: `Comment on line ${line}`, exact: true }).click();
    await page.keyboard.type(words);
  };
  return { ...r, type };
}

const WORDS = [{ line: 1, text: 'Why one?' }];
/** @type {Record<string, { sent: [string, any[]][], stands?: string, says: string }>} */
const STATES = {
  Waiting: { sent: [], says: '' },
  Commented: { sent: [['comment', WORDS]], says: '' },
  Approved: { sent: [['approve', []]], stands: 'Approve', says: 'You approved revision 1' },
  'Changes requested': { sent: [['request_changes', WORDS]], stands: 'Request changes', says: 'You asked for changes to revision 1' },
  'Approved, and then a comment': {
    sent: [
      ['approve', []],
      ['comment', WORDS],
    ],
    stands: 'Approve',
    says: 'You approved revision 1',
  },
};
for (const [state, { sent, stands, says }] of Object.entries(STATES))
  test(`${state}: the verdict that stands is dimmed, and Submit works only with words or a new Approve`, async ({ page }) => {
    const r = await shown(page, state, sent);
    const b = r.block;
    await expect(verdict(b, 'Comment'), 'chosen, whatever was sent').toHaveAttribute('aria-checked', 'true');
    for (const v of ['Comment', 'Approve', 'Request changes']) await (v === stands ? off(verdict(b, v), says) : on(verdict(b, v)));
    await off(submit(b), 'Add a comment first');
    // Pressed anyway, neither does anything.
    const was = r.itemOf().reviews?.length ?? 0;
    if (stands) await verdict(b, stands).click({ force: true });
    await submit(b).click({ force: true });
    await synced(page, room.app);
    await expect(verdict(b, 'Comment')).toHaveAttribute('aria-checked', 'true');
    expect(r.itemOf().reviews?.length ?? 0).toBe(was);
    if (stands !== 'Request changes') {
      await verdict(b, 'Request changes').click();
      await off(submit(b), 'Add a comment that says what to change first');
    }
    if (stands !== 'Approve') {
      await verdict(b, 'Approve').click();
      await on(submit(b));
    }
    if (stands)
      await expect(b.locator('.rv-said'), 'the controls say which stands').toContainText(
        /You approved|You asked for changes|Submitted review: (Approve|Request changes)/,
      );
    // With words, any verdict on offer goes.
    await verdict(b, 'Comment').click();
    await r.type('More.');
    await on(submit(b));
    await submit(b).click();
    await expect.poll(() => r.itemOf().block.threads?.at(-1).comments[0].text).toBe('More.');
    if (stands) await off(verdict(b, stands), says);
  });

test('Submit works as the first word is typed and not once it’s deleted, with no redraw, and the caret stays', async ({ page }) => {
  const r = await shown(page, 'As they type');
  await r.type('');
  const box = r.block.getByRole('textbox', { name: 'Comment on line 3' });
  const node = await r.block.elementHandle();
  await off(submit(r.block), 'Add a comment first');
  const add = r.block.getByRole('button', { name: 'Add draft comment' });
  await off(add, 'Write something first');
  await page.keyboard.type('  ');
  await off(submit(r.block), 'Add a comment first');
  await page.keyboard.type('H');
  await on(submit(r.block));
  await on(add);
  await expect(box).toBeFocused();
  expect(await node?.evaluate((n) => n.isConnected), 'the block wasn’t drawn again').toBe(true);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
  await off(submit(r.block), 'Add a comment first');
  await off(add, 'Write something first');
  await page.keyboard.press('Control+Enter');
  await expect(box, 'an empty box stays open').toBeFocused();
});

test('the boxes that change something are dimmed while that changes nothing: a draft’s edit, a reply and a correction', async ({ page }) => {
  const r = await shown(page, 'Boxes', [['comment', WORDS]]);
  await r.type('A draft.');
  await page.keyboard.press('Control+Enter');
  await r.block.getByRole('button', { name: 'Edit your comment on line 3' }).click();
  const save = r.block.getByRole('button', { name: 'Save comment' });
  await off(save, 'Nothing in it has changed');
  await page.keyboard.press('End');
  await page.keyboard.type(' Longer.');
  await on(save);
  await r.block.getByRole('textbox', { name: /^Edit your comment/ }).fill(' ');
  await off(save, 'Write something first');
  await r.block.getByRole('button', { name: 'Cancel' }).click();
  // What they sent, corrected.
  const thread = r.block.locator('[data-thread="you-1-1"]');
  if ((await thread.locator('.rv-one').getAttribute('aria-expanded')) === 'false') await thread.locator('.rv-one').click();
  await thread.getByRole('button', { name: /^Edit your sent/ }).click();
  const send = r.block.getByRole('button', { name: 'Send correction' });
  await off(send, 'Nothing in it has changed');
  await thread.getByRole('textbox').fill('');
  await off(send, 'Write something first');
  await thread.getByRole('textbox').fill('Why one, and not two?');
  await on(send);
  await thread.getByRole('button', { name: 'Cancel' }).click();
  await thread.getByRole('button', { name: /^Reply/ }).click();
  await off(thread.getByRole('button', { name: 'Add draft reply' }), 'Write something first');
});

test('a verdict sent from a second tab falls back to Comment here, and every draft stays', async ({ page, context }) => {
  const r = await shown(page, 'Second tab');
  await r.type('Mine, not sent.');
  await page.keyboard.press('Control+Enter');
  await verdict(r.block, 'Approve').click();
  const other = await context.newPage();
  await other.goto(page.url());
  await synced(other, room.app);
  const there = other.locator(`[data-block-item="${r.itemOf().id}"]`);
  await verdict(there, 'Approve').click();
  await submit(there).click();
  await expect(verdict(r.block, 'Comment')).toHaveAttribute('aria-checked', 'true');
  await off(verdict(r.block, 'Approve'), 'You approved revision 1');
  await expect(r.block.locator('.status-tag.draft')).toHaveCount(1);
  await on(submit(r.block));
  await other.close();
});

test('Submit is off while a send is on its way; refused, the verdict is chosen again and its words are a draft', async ({ page }) => {
  const r = await shown(page, 'On its way');
  let go = (/** @type {any} */ _answer) => {};
  const held = new Promise((ok) => (go = ok));
  allowPageError(page, /Failed to load resource/);
  await page.route('**/act', async (route) => {
    await held;
    await route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: 'Not now.' }) });
  });
  await r.type('Too long.');
  await page.keyboard.press('Control+Enter');
  await verdict(r.block, 'Request changes').click();
  await submit(r.block).click();
  await off(submit(r.block), 'Your review is on its way');
  go(null);
  await expect(r.block.locator('.review-bar .err')).toContainText('Not now.');
  // An alert drawn again with each key would be read out each time.
  await r.type('M', 2);
  const alert = await r.block.locator('.review-bar .err').elementHandle();
  await page.keyboard.type('ore.');
  expect(await alert?.evaluate((el) => el.isConnected)).toBe(true);
  await page.keyboard.press('Escape');
  await on(submit(r.block));
  // Drawn again, as another agent comments.
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 2, text: 'And two?' }] })).ok).toBe(true);
  await synced(page, room.app);
  await expect(verdict(r.block, 'Request changes')).toHaveAttribute('aria-checked', 'true');
  await expect(r.block.locator('.status-tag.draft')).toHaveCount(1);
});

for (const [lands, refusal] of /** @type {[string, { status: number, error: string } | null][]} */ ([
  ['a revision', null],
  ['a reviewer’s comment', { status: 503, error: 'Postbox is busy.' }],
]))
  test(`refused after ${lands} drew the block again, the verdict shown as chosen is the one the next Submit sends`, async ({ page }) => {
    const r = await shown(page, `Refused after ${lands}`);
    const chosen = r.block.getByRole('radiogroup', { name: 'Verdict' }).locator('[aria-checked="true"]');
    /** @type {any[]} */
    const sent = [];
    let go = () => {};
    const held = new Promise((ok) => (go = () => ok(undefined)));
    allowPageError(page, /Failed to load resource/);
    await page.route('**/act', async (route) => {
      sent.push(route.request().postDataJSON());
      if (sent.length > 1) return route.continue();
      await held;
      // Without one of the spec’s, it’s the server’s own: the answer was for the revision before.
      if (refusal) await route.fulfill({ status: refusal.status, contentType: 'application/json', body: JSON.stringify({ error: refusal.error }) });
      else await route.continue();
    });
    await verdict(r.block, 'Approve').click();
    await submit(r.block).click();
    await expect.poll(() => sent.length).toBe(1);
    await expect(chosen, 'on its way, nothing else is chosen').toHaveText('Comment');
    if (refusal) expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 2, text: 'And two?' }] })).ok).toBe(true);
    else await r.reviseTo(`${TEXT}\nFour.`, TEXT);
    await synced(page, room.app);
    await off(submit(r.block), 'Your review is on its way');
    const answered = page.waitForResponse('**/act');
    go();
    expect((await answered).ok()).toBe(false);
    // Straight after the refusal, with nothing drawn since.
    await on(submit(r.block));
    expect(await chosen.allTextContents()).toEqual(['Approve']);
    await expect(r.block.locator('.review-bar .err')).toContainText(refusal?.error ?? 'This changed while you were answering');
    await submit(r.block).click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1].values.verdict).toBe('approve');
    await expect(chosen, 'sent, it stands and Comment is next').toHaveText('Comment');
    await off(verdict(r.block, 'Approve'), refusal ? 'You approved revision 1' : 'You approved revision 2');
    await expect(r.block.locator('.review-bar .err'), 'and the error is gone').toHaveCount(0);
  });

test('an approval refused after the same one landed from elsewhere isn’t chosen again: it stands, and Comment is next', async ({ page }) => {
  const r = await shown(page, 'Refused, and stands');
  let go = () => {};
  const held = new Promise((ok) => (go = () => ok(undefined)));
  allowPageError(page, /Failed to load resource/);
  await page.route('**/act', async (route) => {
    await held;
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Postbox is busy.' }) });
  });
  await verdict(r.block, 'Approve').click();
  await submit(r.block).click();
  await room.app.rt.act(r.where, r.itemOf().id, 'submit', { verdict: 'approve', comments: [] });
  await synced(page, room.app);
  const answered = page.waitForResponse('**/act');
  go();
  await answered;
  await off(submit(r.block), 'Add a comment first');
  await expect(verdict(r.block, 'Comment')).toHaveAttribute('aria-checked', 'true');
  await off(verdict(r.block, 'Approve'), 'You approved revision 1');
});

test('the arrow keys go between the verdicts, the dimmed one too, and choose none', async ({ page }) => {
  const r = await shown(page, 'Arrows', [['approve', []]]);
  await verdict(r.block, 'Comment').focus();
  for (const [key, name] of [
    ['ArrowRight', 'Approve'],
    ['ArrowRight', 'Request changes'],
    ['ArrowRight', 'Comment'],
    ['ArrowLeft', 'Request changes'],
  ]) {
    await page.keyboard.press(key);
    await expect(verdict(r.block, name)).toBeFocused();
  }
  await expect(verdict(r.block, 'Comment')).toHaveAttribute('aria-checked', 'true');
});

test('a reviewer’s approval stays in the line under the header after a comment of its own', async ({ page }) => {
  const r = await shown(page, 'A reviewer’s');
  for (const args of [{ verdict: 'approve' }, { verdict: 'comment', comments: [{ line: 2, text: 'A note.' }] }])
    expect((await r.tools('critic').review_block({ blockId: r.blockId, ...args })).ok).toBe(true);
  await synced(page, room.app);
  // critic gave it with no turn that carried the draft’s chart, so the line says so (#2581).
  await expect(r.block.locator('.rv-who')).toContainText('criticapproved without having received the pictures(not required)');
});

for (const view of ['Preview', 'Lines'])
  test(`a review whose agent was removed offers no comment and no verdict in ${view}, keeps its drafts, and is dismissed`, async ({ page }) => {
    const r = await shown(page, `Removed, ${view}`, [['comment', WORDS]]);
    await r.type('A draft.');
    await page.keyboard.press('Control+Enter');
    room.app.rt.threads.patchItem(r.where, r.itemOf().id, { deletedAgent: true });
    await synced(page, room.app);
    await viewRadio(r.block, view).click();
    await expect(submit(r.block)).toHaveCount(0);
    await expect(r.block.getByRole('radiogroup', { name: 'Verdict' })).toHaveCount(0);
    await expect(r.block.getByRole('button', { name: /^Comment on line/ })).toHaveCount(0);
    await expect(r.block.locator('.status-tag.draft')).toHaveCount(1);
    await r.block.getByRole('button', { name: 'Dismiss' }).click();
    await expect(r.block.locator('.closed-note')).toContainText('Dismissed by you');
  });
