// #2215: the person takes part in a review like any reviewer. The verdict starts at Comment; every thread has Reply and
// Resolve or Reopen; and after a verdict the review stays open, so a second round goes without a revision. The author
// hears each send, and each resolve or reopen, as an event.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { openThreads, viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
/** What the author heard, as events. @type {any[]} */
const heard = [];
test.beforeAll(async () => {
  room = await roundsRoom('review-reply');
  arrange.withAdapter(room.app.rt, {
    name: 'mock',
    async deliver(/** @type {any} */ s, /** @type {any} */ m) {
      if (s.handle === 'author' && m.kind === 'event') heard.push(...(m.earlier ?? []), m.event);
    },
  });
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('#2215 Comment by default; a reply in an agent’s thread, then a second round after the verdict, each heard; resolve and reopen', async ({ page }) => {
  const r = await room.open(page, 'Reply and send again');
  await r.comment();
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await openThreads(r.block);
  const verdict = r.block.getByRole('radiogroup', { name: 'Verdict' });
  await expect(verdict.getByRole('radio', { name: 'Comment', exact: true }), 'the default verdict').toHaveAttribute('aria-checked', 'true');

  // A reply in @critic’s first thread.
  const critic = r.itemOf().block.threads.find((/** @type {any} */ t) => t.comments[0].author === '@critic');
  await r.block
    .getByRole('button', { name: /^Reply in critic’s thread/ })
    .first()
    .click();
  const box = r.block.getByRole('textbox', { name: /^Reply in critic’s thread/ });
  await expect(box).toBeFocused();
  await box.fill('Agreed, **say why**.');
  await r.block.getByRole('button', { name: 'Add draft reply' }).click();
  await expect(r.block.locator('.rv-thread .rv-thread strong', { hasText: 'say why' }), 'the draft reply renders in its thread').toBeVisible();
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect
    .poll(
      () =>
        r
          .itemOf()
          .block.threads.find((/** @type {any} */ t) => t.id === critic.id)
          .comments.at(-1)?.text,
    )
    .toBe('Agreed, **say why**.');
  await expect.poll(() => heard.filter((e) => e.action === 'submit').length, { message: 'the author heard the send' }).toBe(1);
  await expect(r.block.locator('.status-tag.draft'), 'what it sent left the draft').toHaveCount(0);

  // The review stays open: a second round, with Request changes, and no revision.
  await expect(r.block.locator('.answered-note')).toBeVisible();
  await verdict.getByRole('radio', { name: 'Request changes', exact: true }).click();
  await r.block
    .getByRole('button', { name: /^Reply in critic’s thread/ })
    .first()
    .click();
  await r.block.getByRole('textbox', { name: /^Reply in critic’s thread/ }).fill('And one more.');
  await r.block.getByRole('button', { name: 'Add draft reply' }).click();
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect.poll(() => heard.filter((e) => e.action === 'submit').length, { message: 'and the second' }).toBe(2);
  expect(heard.filter((e) => e.action === 'submit').at(-1).values.verdict).toBe('request_changes');
  expect(r.itemOf().revision ?? 1, 'no revision').toBe(1);
  await expect(verdict.getByRole('radio', { name: 'Request changes', exact: true }), 'the verdict stands').toHaveAccessibleDescription(
    'You asked for changes to revision 1',
  );
});

test('#2215 Resolve and Reopen keep focus on the thread’s control and wake no one; Dismiss closes the review after a verdict', async ({ page }) => {
  const r = await room.open(page, 'Resolve and dismiss');
  await r.comment();
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await openThreads(r.block);
  await r.block.getByRole('radio', { name: 'Approve', exact: true }).click();
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect.poll(() => r.itemOf().answered, { message: 'the verdict landed' }).toBe(true);
  await expect(r.block.locator('.answered-note')).toBeVisible();
  // Resolve, then reopen, @perf’s first thread: focus stays on its control, renamed by what it does now.
  const perf = r.itemOf().block.threads.find((/** @type {any} */ t) => t.comments[0].author === '@perf');
  const status = () => r.itemOf().block.threads.find((/** @type {any} */ t) => t.id === perf.id).status;
  await r.block.locator(`[data-part="resolve:${perf.id}"]`).click();
  await expect.poll(status).toBe('resolved');
  await expect(r.block.locator(`[data-part="resolve:${perf.id}"]`), 'focus stays on the thread’s control').toBeFocused();
  await expect(r.block.locator(`[data-part="resolve:${perf.id}"]`)).toHaveText('Reopen');
  // Once the page has drawn the resolve, focus is still there, and Enter reopens.
  await synced(page, room.app);
  await expect(r.block.locator(`[data-part="resolve:${perf.id}"]`)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(status).toBe('open');
  // Neither wakes the author: each waits as a notice that rides its next turn (the owner’s ruling of 11 December 2026).
  expect(heard.filter((e) => e.action === 'resolve' || e.action === 'reopen')).toEqual([]);
  const author = arrange.agentIn(room.app.rt, r.thread.id, 'author');
  expect(
    room.app.rt.delivery
      .waiting(author.id)
      .filter((/** @type {any} */ e) => e.about?.threadId === perf.id)
      .map((/** @type {any} */ e) => e.about.status),
  ).toEqual(['resolved', 'open']);

  // After the verdict, Dismiss still closes the review.
  await r.block.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect.poll(() => r.itemOf().closed?.by).toBe('person');
});

test('#2215 a reply being typed as its thread’s text goes stays in the draft, where it was, with the old text, and goes on', async ({ page }) => {
  const text = 'One.\nTwo, to be cut.\nThree.';
  const r = await room.open(page, 'Reply as its text goes', { content: text });
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 2, text: 'Why cut it?' }] })).ok).toBe(true);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await openThreads(r.block);
  await r.block.getByRole('button', { name: /^Reply in critic’s thread/ }).click();
  await page.keyboard.type('It mattered');
  await r.reviseTo('One.\nThree.', text);
  await synced(page, room.app);
  await page.keyboard.type(' to me.');
  const thread = r.block.locator('.rv-doc [data-thread="critic-1"]');
  const box = thread.getByRole('textbox', { name: 'Reply in critic’s thread on line 2 of revision 1' });
  await expect(box).toHaveValue('It mattered to me.');
  await expect(box).toBeFocused();
  await expect(thread).toContainText('Its text changed');
  await expect(thread.locator('.rv-old')).toHaveText('Two, to be cut.');
  // As a draft reply too, until it’s sent; then the thread is read on its revision.
  await page.keyboard.press('Control+Enter');
  await expect(thread.locator('.status-tag.draft')).toBeVisible();
  await thread.getByRole('button', { name: /^Delete/ }).click();
  await expect(thread).toHaveCount(0);
});

test('#2215 a comment the person resolves stays where it is until the next revision, then is read on its own', async ({ page }) => {
  const r = await room.open(page, 'Stays put', { revisions: 3 });
  // Started on revision 1, and open again on 3.
  const threads = r.itemOf().block.threads.map((/** @type {any} */ t) => (t.id === 'critic-1' ? { ...t, status: 'open' } : t));
  const { id, title, fallback, format, version, type, content } = r.itemOf().block;
  expect((await r.tools('author').update_block({ block: { id, title, fallback, format, version, type, content, threads } })).ok).toBe(true);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await openThreads(r.block);
  const thread = r.block.locator('[data-thread="critic-1"]');
  await thread.getByRole('button', { name: /^Resolve/ }).click();
  await expect(thread.locator('.status-tag').first()).toHaveText('Resolved');
  await expect(r.block.locator('.rv-said')).not.toContainText('open');
  await settled(page);
  await expect(thread, 'still there').toBeVisible();
  await r.revise();
  await synced(page, room.app);
  await expect(thread).toHaveCount(0);
});

test('#2215 Reply or Reopen on an older revision goes back to the draft, with that comment in it', async ({ page }) => {
  const r = await room.open(page, 'From an older revision', { revisions: 3, settled: true });
  const openFirst = async () => {
    await r.block.locator('.rv-revision').click();
    await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
    await expect(r.block.locator('.app-note')).toContainText('Viewing revision 1');
    await openThreads(r.block, ['critic-1']);
  };
  const thread = r.block.locator('[data-thread="critic-1"]');
  await viewRadio(r.block, 'Lines').click();
  await openFirst();
  await thread.getByRole('button', { name: /^Reply/ }).click();
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 3');
  await expect(thread.getByRole('textbox')).toBeFocused();
  await expect(thread).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(thread, 'finished, with nothing written in it').toHaveCount(0);
  await openFirst();
  await thread.getByRole('button', { name: /^Reopen/ }).click();
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 3');
  await expect(thread.locator('.status-tag').first()).toHaveText('Open');
  await expect(thread).toBeInViewport();
  expect(r.itemOf().block.threads[0].status).toBe('open');
});

test('#2215 a double click on Resolve, a second one however late, or Enter held down resolves once, and undoes nothing', async ({ page }) => {
  const r = await room.open(page, 'Resolve once', { content: 'One.\nTwo.\nThree.' });
  const lines = [1, 2, 3].map((line) => ({ line, text: `On ${line}.` }));
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: lines })).ok).toBe(true);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await openThreads(r.block);
  const notices = () => room.app.rt.delivery.inbox(r.itemOf().sessionId).filter((/** @type {any} */ e) => e.source === 'notice').length;
  const resolve = (/** @type {number} */ line) => r.block.getByRole('button', { name: `Resolve critic’s thread on line ${line}` });
  const reopen = (/** @type {number} */ line) => r.block.getByRole('button', { name: `Reopen critic’s thread on line ${line}` });
  const middle = async (/** @type {import('@playwright/test').Locator} */ button) => {
    await synced(page, room.app);
    await button.scrollIntoViewIfNeeded();
    const at = await button.boundingBox();
    if (!at) throw new Error('The button has no box.');
    return /** @type {[number, number]} */ ([at.x + at.width / 2, at.y + at.height / 2]);
  };
  const statuses = () => r.itemOf().block.threads.map((/** @type {any} */ t) => t.status);
  await page.mouse.dblclick(...(await middle(resolve(1))));
  await expect(reopen(1)).toBeVisible();
  // Clicked again where Resolve was once Reopen is drawn, as a late second click on a slow link is: nothing is there.
  const was = await middle(resolve(2));
  await page.mouse.click(...was);
  await expect(reopen(2)).toBeVisible();
  await page.mouse.click(...was);
  // Held down for two seconds, as a keyboard repeats it: long enough for each answer to come back before the next press.
  await resolve(3).focus();
  for (let i = 0; i < 60; i++) {
    await page.keyboard.down('Enter');
    // Two frames, about 33 ms.
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  }
  await page.keyboard.up('Enter');
  await synced(page, room.app);
  expect(statuses()).toEqual(['resolved', 'resolved', 'resolved']);
  expect(notices(), 'the author hears each once').toBe(3);
  // Nor is anything where Reopen was.
  const back = await middle(reopen(1));
  await page.mouse.click(...back);
  await expect(resolve(1)).toBeVisible();
  await page.mouse.click(...back);
  await synced(page, room.app);
  expect(statuses()).toEqual(['open', 'resolved', 'resolved']);
  // Pressed again on purpose, Reopen reopens.
  await reopen(3).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => r.itemOf().block.threads[2].status).toBe('open');
});

test('#2215 what was said of the draft and what the person sent are apart in the controls row', async ({ page }) => {
  // Wide enough for both on one line.
  await page.setViewportSize({ width: 1600, height: 900 });
  const r = await room.open(page, 'Apart', { content: 'One.' });
  expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'request_changes', comments: [{ line: 1, text: 'Why?' }] })).ok).toBe(true);
  await synced(page, room.app);
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(r.block.locator('.rv-said .answered-note')).toBeVisible();
  // Polled: the agent’s turn reading the answer redraws the block once more (answerDelivered), and a row read as it’s
  // replaced measures nothing (#2602).
  const gap = () =>
    r.block.locator('.rv-said').evaluate((said) => {
      const text = document.createRange();
      text.selectNode(/** @type {Node} */ (said.firstChild));
      return /** @type {Element} */ (said.querySelector('.answered-note')).getBoundingClientRect().left - text.getBoundingClientRect().right;
    });
  await expect.poll(gap).toBeGreaterThanOrEqual(8);
});

test('#2215 a reply being written stays, with its words and focus, when its thread is gone, and can still go as a draft', async ({ page }) => {
  const r = await room.open(page, 'Deleted thread', { content: 'One.\nTwo.' });
  const base = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'x', format: 'markdown', content: 'One.\nTwo.' };
  const threads = [{ id: 'own-1', status: 'open', line: 2, comments: [{ author: '@author', text: 'A note to myself.' }] }];
  expect((await r.tools('author').update_block({ block: { ...base, threads } })).ok).toBe(true);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await openThreads(r.block);
  const thread = r.block.locator('[data-thread="own-1"]');
  await thread.getByRole('button', { name: /^Reply/ }).click();
  await page.keyboard.type('Half a ');
  // No update takes a thread away (#2217), so the store drops it.
  arrange.setItem(room.app.rt, r.where, r.itemOf().id, { block: { ...r.itemOf().block, threads: [] } });
  await synced(page, room.app);
  await expect(thread).toContainText('Your reply in a comment its agent deleted');
  await page.keyboard.type('thought');
  await expect(thread.getByRole('textbox')).toHaveValue('Half a thought');
});

test('#2215 Submit pressed again while a send is on its way sends nothing more', async ({ page }) => {
  const r = await room.open(page, 'One send at a time', { content: 'One.\nTwo.' });
  await viewRadio(r.block, 'Lines').click();
  await r.block.getByRole('button', { name: 'Comment on line 2', exact: true }).click();
  await page.keyboard.type('Why two?');
  const posts = [];
  let go = () => {};
  const held = new Promise((ok) => (go = () => ok(undefined)));
  await page.route('**/act', async (route) => {
    posts.push(route.request().postDataJSON());
    await held;
    await route.continue();
  });
  const submit = r.block.getByRole('button', { name: 'Submit review', exact: true });
  await submit.click();
  await expect.poll(() => posts.length).toBe(1);
  // It’s dimmed, and pressing it anyway does nothing.
  await submit.click({ force: true });
  await submit.click({ force: true });
  go();
  await expect(r.block.locator('.answered-note')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(r.itemOf().block.threads).toHaveLength(1);
});
