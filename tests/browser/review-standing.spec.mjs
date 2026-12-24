// What a review says of where it stands (#2221, designs/review-state.md, “What the person sees”): its state and whom it
// waits on in the header, each reviewer in the line under it, and the border. Rows 3a.24a, 3a.28, 3a.32, 3a.35, 3a.36 to
// 3a.36b, 3a.36e, 3a.39 and 3a.40 of its cases.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';
import { expectTidyText } from './text-layout.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-standing');
  // A reviewer’s turn stays open until the spec says its verdict, so an ask is one that’s in hand.
  const deliver = (/** @type {any} */ _se, /** @type {any} */ _m, /** @type {any} */ ctx) =>
    new Promise((end) => ctx.signal.addEventListener('abort', () => end(undefined), { once: true }));
  arrange.withAdapter(room.app.rt, { name: 'mock', deliver });
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const TEXT = '# The plan\n\nWe index the log first.\n\nThe budget is 40 GB.';
const WHY = [{ line: 3, text: 'Why first?' }];

/** @param {import('@playwright/test').Page} page @param {string} title @param {any} [opts] */
async function shown(page, title, opts = {}) {
  const r = await room.open(page, title, { content: TEXT, ...opts });
  const box = r.block;
  const said = async (/** @type {string} */ handle, /** @type {string} */ verdict, /** @type {any[]} */ comments = []) => {
    const a = await r.tools(handle).review_block({ blockId: r.blockId, verdict, comments });
    expect(a.ok, a.message).toBe(true);
  };
  const { rt } = room.app;
  return {
    ...r,
    said,
    state: box.locator('.rv-state'),
    waits: box.locator('.rv-waits, .rv-waits-you'),
    line: box.locator('.rv-who'),
    you: (/** @type {string} */ verdict, /** @type {any[]} */ comments = [], /** @type {string} */ person = 'pn_sam') =>
      rt.act(r.where, r.itemOf().id, 'submit', { verdict, comments, settles: [] }, r.itemOf().revision ?? 1, { id: person, keep() {} }),
    /** The author has read what was said, and handles every comment with the text as it was. */
    async address() {
      const it = r.itemOf();
      if (it.answer) rt.threads.patchItem(r.where, it.id, { answer: { ...it.answer, read: true } });
      const threads = it.block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' }));
      const a = await r.tools('author').update_block({ block: { ...it.block, threads } });
      expect(a.ok, a.message).toBe(true);
    },
  };
}
/**
 * The border of an element, and its color by the token it’s meant to be. Read with expect.poll: a redraw can replace the
 * block between the locator and the read, and a detached element’s computed border is empty.
 * @param {import('@playwright/test').Locator} el @param {string} token
 */
const border = (el, token) =>
  el.evaluate((/** @type {HTMLElement} */ e, t) => {
    const probe = document.createElement('i');
    probe.style.color = `var(${t})`;
    e.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    const { borderTopWidth, borderTopColor, borderTopStyle } = getComputedStyle(e);
    return [borderTopWidth, borderTopColor === want, borderTopStyle];
  }, token);

test('a review between agents waits on them and needs nothing of you; once they approve it waits on you, and then it’s accepted', async ({ page }) => {
  const r = await shown(page, 'Between agents', { required: ['critic', 'perf', 'you'] });
  await expect(r.state).toHaveText('In review');
  await expect(r.waits).toHaveText('Waiting on critic and perf');
  // Words alone, so going to the review still lands on what answers it (answer-control.mjs).
  await expect(r.block.locator('.rv-standing, .rv-who').locator('button, input, select, textarea, a, [tabindex]')).toHaveCount(0);
  await expect(r.line).toHaveText('critichasn’t reviewed it yetperfhasn’t reviewed it yetYou’reasked last');
  await expect(r.block.locator('.rv-waits-you')).toHaveCount(0);
  await expect.poll(() => border(r.block, '--line')).toEqual(['2px', true, 'solid']);

  await r.said('critic', 'approve');
  await expect(r.waits).toHaveText('Waiting on perf');
  await expect(r.line).toContainText('criticapproved');
  await r.said('perf', 'approve');
  await expect(r.block.locator('.rv-waits-you')).toHaveText('Waiting on you');
  await expect(r.line).toContainText('Youhaven’t reviewed it yet');
  await expect.poll(() => border(r.block, '--text')).toEqual(['2px', true, 'solid']);

  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await r.block.getByRole('button', { name: 'Submit review' }).click();
  await expect(r.state).toHaveText('Accepted');
  await expect(r.waits).toHaveCount(0);
  await expect(r.line).toContainText('Youapproved');
  await expect.poll(() => border(r.block, '--good')).toEqual(['2px', true, 'solid']);
});

test('rejected, it waits on its author; a change puts it in review again; closed, it says how it ended', async ({ page }) => {
  const r = await shown(page, 'Rejected', { required: ['critic', 'you'] });
  await r.said('critic', 'request_changes', WHY);
  await expect(r.state).toHaveText('Rejected');
  await expect(r.waits).toHaveText('Waiting on author');
  await expect(r.line).toContainText('criticasked for changes');
  await expect.poll(() => border(r.block, '--alert-ink')).toEqual(['2px', true, 'solid']);
  await r.address();
  await expect(r.line).toContainText('criticasked for changes given the pictures only as files to open; author answered');
  await r.reviseTo(`${TEXT}\nMore.`, TEXT);
  await expect(r.state).toHaveText('In review');
  await expect(r.line).toContainText('critichasn’t reviewed revision 2 yet');

  await r.said('critic', 'request_changes', [{ line: 1, text: 'No.' }]);
  await expect(r.state).toHaveText('Rejected');
  await r.block.getByRole('button', { name: 'Dismiss' }).click();
  await expect(r.state).toHaveText('Closed · rejected');
  await expect(r.waits).toHaveCount(0);
  await expect.poll(() => border(r.block, '--line')).toEqual(['2px', true, 'dashed']);
});

test('an older revision on screen says which the state is of', async ({ page }) => {
  const r = await shown(page, 'Older', { required: ['critic', 'perf'] });
  await r.reviseTo(`${TEXT}\nMore.`, TEXT);
  await r.said('critic', 'approve');
  await r.said('perf', 'approve');
  await expect(r.state).toHaveText('Accepted');
  await r.block.locator('.rv-revision').click();
  await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
  await expect(r.state).toHaveText('Accepted · revision 2');
});

test('an agent the review waits on that can’t review says why, and no more once it can', async ({ page }) => {
  const { rt } = room.app;
  const stopped = await shown(page, 'Can’t review', { required: ['critic', 'perf'] });
  const se = (/** @type {string} */ handle) => arrange.agentIn(rt, stopped.thread.id, handle);
  await expect(stopped.line).toContainText('critichasn’t reviewed it yet');
  rt.stop(se('critic').id, { by: 'you' });
  await expect(stopped.line).toContainText('criticdidn’t review it when asked');
  rt.sessions.update(se('perf').id, { quota: { until: Date.now() + 1e7 } });
  // With the review as it was: the line follows the agent’s session.
  await expect(stopped.line).toContainText('perfis out of quota');
  rt.sessions.update(se('perf').id, { quota: null });
  await expect(stopped.line).toContainText('perfhasn’t reviewed it yet');
});

test('3a.28 you asked for changes, then its only required agent left: it waits on its author, not you, and says the agent left (#2545)', async ({ page }) => {
  const { rt } = room.app;
  const r = await shown(page, 'Reviewer left', { required: ['critic'] });
  await r.you('request_changes', WHY);
  await r.address();
  await r.reviseTo(`${TEXT}\nMore.`, TEXT);
  await expect(r.waits).toHaveText('Waiting on critic');
  await expect(r.line).toContainText('You’reasked last');
  rt.deleteSession(arrange.agentIn(rt, r.thread.id, 'critic').id);
  // Your approval can’t accept it without critic’s, so only its author, naming another reviewer, moves it on.
  await expect(r.waits).toHaveText('Waiting on author');
  await expect(r.state).toHaveText('In review');
  await expect(r.line).toContainText('criticleft the conversation');
  await expect(r.line).not.toContainText('asked last');
  await expect(r.block.locator('.rv-waits-you')).toHaveCount(0);
});

test('two people: a request for changes is its own person’s, and answers in its comments leave it waiting on the author', async ({ page }) => {
  const { rt } = room.app;
  for (const [id, name] of [
    ['pn_sam', 'Sam Roe'],
    ['pn_robin', 'Robin Lee'],
  ])
    rt.store.emit('person', { id, name, profile: {}, identity: { provider: 'test', issuer: 'test', subject: id }, username: id });
  const r = await shown(page, 'Two people', { required: ['you'] });
  await r.you('request_changes', WHY, 'pn_robin');
  await expect(r.line).toContainText('Robin Leeasked for changes');
  await r.you('approve', [], 'pn_sam');
  await expect(r.state).toHaveText('Rejected');
  await expect(r.line).toHaveText('Robin Leeasked for changesSam Roeapproved');
  await r.address();
  // Answers in Robin’s comments don’t ask Robin again: only changed text does (#2573).
  await expect(r.waits).toHaveText('Waiting on author');
  await expect(r.block.locator('.rv-waits-you')).toHaveCount(0);
  await expect.poll(() => border(r.block, '--alert-ink')).toEqual(['2px', true, 'solid']);
  await r.you('approve', [], 'pn_robin');
  await expect(r.state).toHaveText('Accepted');
});

test('#2573 your request for changes waits on its author while it answers your comments, and on you again once it revises', async ({ page }) => {
  const r = await shown(page, 'Answered', { required: ['you'] });
  await r.you('request_changes', WHY, /** @type {any} */ (null)); // the one looking, named as no one
  await expect(r.state).toHaveText('Rejected');
  await r.address();
  await expect(r.waits).toHaveText('Waiting on author');
  await expect(r.block.locator('.rv-waits-you')).toHaveCount(0);
  await expect(r.line).toHaveText('Youasked for changes');
  await r.reviseTo(`${TEXT}\nMore.`, TEXT);
  await expect(r.state).toHaveText('In review');
  await expect(r.block.locator('.rv-waits-you')).toHaveText('Waiting on you');
});

test('on a review that doesn’t require you, the note before Submit says what your verdict does', async ({ page }) => {
  const r = await shown(page, 'Agents alone', { required: ['critic', 'perf'] });
  const note = r.block.locator('.rv-also');
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await expect(note).toHaveText('It still waits on critic and perf');
  await r.block.getByRole('radio', { name: 'Request changes' }).click();
  await expect(note).toHaveText('You’ll be asked to approve it too');
  await r.block.getByRole('radio', { name: 'Comment' }).click();
  await expect(note).toHaveText('');
  await r.said('critic', 'approve');
  await r.said('perf', 'approve');
  await expect(r.state).toHaveText('Accepted');
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await expect(note).toHaveText('');
  await r.block.getByRole('button', { name: 'Submit review' }).click();
  await expect(r.line).toContainText('Youapproved(not required)');
});

test('an approval settles what this page showed as addressed, not what the author addressed as it was sent', async ({ page }) => {
  const r = await shown(page, 'Settles', { required: ['you'] });
  const me = await page.evaluate(() =>
    fetch('/api/state')
      .then((x) => x.json())
      .then((s) => s.config.me.id),
  );
  await r.you('request_changes', [...WHY, { line: 5, text: 'For how long?' }], me);
  const { rt } = room.app;
  const it = r.itemOf();
  rt.threads.patchItem(r.where, it.id, { answer: { ...it.answer, read: true } });
  const handled = (/** @type {number} */ n) =>
    r.tools('author').update_block({
      block: {
        ...it.block,
        threads: r.itemOf().block.threads.map((/** @type {any} */ t, /** @type {number} */ i) => (i < n ? { ...t, status: 'resolved' } : t)),
      },
    });
  expect((await handled(1)).ok).toBe(true);
  const waiting = r.block.locator('.rv-waiting');
  await expect(waiting).toHaveText('1 open, 1 of yours addressed');
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await expect(r.block.locator('.rv-also')).toHaveText('Approve also resolves your addressed comment');
  // The other is addressed while the press is on its way.
  await page.route('**/act', async (route) => {
    expect((await handled(2)).ok).toBe(true);
    await route.continue();
  });
  await r.block.getByRole('button', { name: 'Submit review' }).click();
  await expect(r.state).toHaveText('Accepted');
  await expect(waiting).toHaveText('1 of yours addressed');
  expect(r.itemOf().block.threads.map((/** @type {any} */ t) => t.status)).toEqual(['resolved', 'addressed']);
});

for (const [width, topic] of /** @type {[number, boolean][]} */ ([
  [1440, false],
  [1280, false],
  [760, false],
  [1440, true],
  [375, true],
]))
  test(`no control in the header moves between states, and its words stay whole, at ${width} px${topic ? ' in a thread’s panel' : ''}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const r = await shown(page, `Holds ${width} ${topic}`, {
      required: ['critic', 'perf', 'style', 'you'],
      name: 'the-storage-plan-for-the-first-quarter.md',
      topic,
    });
    const places = async () => {
      await settled(page);
      const top = (await r.block.boundingBox())?.y ?? 0;
      const at = await r.block
        .locator('.block-head button')
        .evaluateAll((all) => all.map((b) => b.getBoundingClientRect()).map(({ x, y, width: w }) => [x, y, w]));
      return at.map(([x, y, w]) => [x, y - top, w].map(Math.round));
    };
    const was = await places();
    const same = async (/** @type {string} */ state) => {
      await expect(r.state).toHaveText(state);
      // Polled: an answer’s agent reading it redraws the block once more (answerDelivered), and a block read as it’s
      // replaced has no box; a detached state would fit by measuring nothing (#2602).
      await expect.poll(places, { message: state }).toEqual(was);
      await expect.poll(() => r.state.evaluate((e) => e.isConnected && e.scrollWidth <= e.clientWidth), { message: `${state} is whole` }).toBe(true);
    };
    await same('In review');
    await r.said('critic', 'request_changes', WHY);
    await same('Rejected');
    for (const h of ['critic', 'perf', 'style']) await r.said(h, 'approve');
    await expect(r.block.locator('.rv-waits-you')).toHaveText('Waiting on you');
    await same('In review');
    await r.you('approve');
    await same('Accepted');
    // A row of its own for the state, or one row for all: a button left alone under the rest is neither.
    const rows = new Set(was.map(([, y]) => Math.round(y / 34)));
    expect(rows.size, 'rows of controls').toBeLessThanOrEqual(width > 700 && !topic ? 1 : 2);
    await expectTidyText(page, `the review at ${width}`);
  });

test('by screen reader, the block’s name says the state and whom it waits on, full screen too, and nothing is announced', async ({ page }) => {
  const r = await shown(page, 'By name', { required: ['critic', 'you'] });
  await expect(r.block).toHaveAccessibleName('plan.md In review Waiting on critic');
  await r.said('critic', 'approve');
  await expect(r.block).toHaveAccessibleName('plan.md In review Waiting on you');
  await expect(r.block.locator('.block-head [role="status"], .block-head [aria-live], .rv-who[aria-live]')).toHaveCount(0);
  await r.block.getByRole('button', { name: 'Full screen' }).click();
  const full = page.getByRole('dialog', { name: 'plan.md In review Waiting on you' });
  await expect(full).toBeVisible();
  await expect.poll(() => border(full, '--text')).toEqual(['2px', true, 'solid']);
  await r.you('request_changes', WHY);
  await expect(page.getByRole('dialog', { name: 'plan.md Rejected Waiting on author' })).toBeVisible();
  await page.keyboard.press('Escape');
});
