// #2215: what an answered review keeps on the page: its standing verdict after a reload, no draft of a comment that was
// already sent, and its app, which holds the person’s marks, however far off screen it is.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { reviewIn } from '../review-item.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('review-answer-guards');
  arrange.withAdapter(app.rt, { name: 'mock', async deliver() {} });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** A conversation with one agent, and its tools. @param {string} title */
function room(title) {
  const { rt, store } = app;
  const projectId = Object.values(store.state.projects)[0].id;
  const thread = rt.createThread({ projectId, title, personaIds: [arrange.persona(rt, 'researcher').id] });
  const itemOf = (/** @type {string} */ id) => reviewIn(rt, thread.id, id);
  return { thread, itemOf, tools: rt.toolsFor(arrange.agentIn(rt, thread.id).id) };
}

test('#2215 after a reload, an answered review says its verdict stands, starts at Comment, and drafts nothing it already sent', async ({ page }) => {
  const { thread, itemOf, tools } = room('Standing verdict');
  const block = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nTwo.' };
  expect(tools.show_block({ block }).ok).toBe(true);
  const { id } = itemOf('plan');
  await app.rt.act(thread.id, id, 'submit', { verdict: 'request_changes', comments: [{ line: 2, text: 'Already sent.' }] }, 1);
  // As a reload before the page drew the send leaves it: the sent comment is still in the kept draft, beside a new one.
  await page.addInitScript(
    ([key, kept]) => localStorage.setItem(key, kept),
    [
      `pb-review-draft-${id}`,
      JSON.stringify({
        revision: 1,
        comments: [
          { line: 2, text: 'Already sent.' },
          { line: 1, text: 'Not sent yet.' },
          { line: 1, text: 'Already sent.' },
        ],
        // The send that took each, as the page keeps it.
        sent: [[{ revision: 1, at: itemOf('plan').answer.at }], [], []],
        on: block.content,
      }),
    ],
  );
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const review = page.locator(`#main [data-key="${id}"]`);
  await expect(review.getByRole('radio', { name: 'Request changes', exact: true }), 'the verdict that stands').toHaveAccessibleDescription(
    'You asked for changes to revision 1',
  );
  await expect(review.getByRole('radio', { name: 'Comment', exact: true })).toHaveAttribute('aria-checked', 'true');
  await review.getByRole('radio', { name: 'Lines' }).click();
  await expect(review.locator('.status-tag.draft'), 'the two not sent are drafts, one in the words of the sent one on another line').toHaveCount(2);
  await expect(review.getByText('Not sent yet.', { exact: true })).toBeVisible();
});

test('#2215 a review’s app stays loaded far off screen, after a verdict too', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { thread, itemOf, tools } = room('Far off');
  const passed = (/** @type {string} */ id) => expect.poll(() => app.store.state.apps[id]?.check.status, { timeout: 15_000 }).toMatch(/^(passed|note)$/);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  expect(tools.show_app({ id: 'far', title: 'Far', code: '<main><p>One</p></main>' }).ok).toBe(true);
  await passed('far');
  expect(
    tools.show_block({ block: { id: 'rv-far', type: 'review', version: 1, title: 'Far', fallback: 'Review the app', format: 'app', appId: 'far' } }).ok,
  ).toBe(true);
  // Another app right under it, so it leaves the screen after the review does.
  expect(tools.show_app({ id: 'under', title: 'Under', code: '<main><p>Two</p></main>' }).ok).toBe(true);
  await passed('under');
  await app.rt.act(thread.id, itemOf('rv-far').id, 'submit', { verdict: 'approve', comments: [], shownVersion: 1 }, 1);
  await synced(page, app);
  const review = page.locator('.rv-box');
  await expect(review.locator('iframe.app-iframe'), 'the review’s app to load').toHaveAttribute('data-sized', '1');
  for (let i = 1; i <= 40; i++)
    arrange.post(app.rt, thread.id, { kind: 'user', text: `After ${i}: a line to give the page some length, long enough to wrap in a narrow window.` });
  await synced(page, app);
  const under = page.locator('.app-holder').last();
  await expect(under.locator('.app-placeholder', { hasText: 'Unloaded while off screen' }), 'the app under it unloaded').toHaveCount(1);
  await expect(review.locator('iframe.app-iframe'), 'the review’s app is still there').toHaveCount(1);
});

test('#2215 a reload while a send is on its way loses nothing: a draft again, and once it lands, no draft', async ({ page }) => {
  for (const lands of [false, true]) {
    const { thread, itemOf, tools } = room(`In flight, ${lands ? 'lands' : 'lost'}`);
    const block = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nTwo.' };
    expect(tools.show_block({ block }).ok).toBe(true);
    // Loaded whole, not as a change of address in a page that may not have heard of this conversation yet.
    await page.goto('about:blank');
    await page.goto(`${app.origin}/#/t/${thread.id}`);
    await synced(page, app);
    const { id } = itemOf('plan');
    const review = page.locator(`#main [data-key="${id}"]`);
    await review.getByRole('radio', { name: 'Lines' }).click();
    await review.getByRole('button', { name: 'Comment on line 2', exact: true }).click();
    await page.keyboard.type('My long careful comment');
    await review.getByRole('button', { name: 'Add draft comment' }).click();
    // The answer’s request stays on its way, while an agent’s update draws the review again.
    /** @type {any} */
    let posted;
    await page.route('**/act', (route) => {
      posted = route.request().postDataJSON().values;
    });
    await review.getByRole('button', { name: 'Submit review', exact: true }).click();
    await expect.poll(() => posted).toBeTruthy();
    if (!lands) expect((await tools.update_block({ block: { ...block, title: 'renamed.md' } })).ok).toBe(true);
    await synced(page, app);
    // The page is left with the request on its way, and the send lands after, or never does: the page hears of neither.
    await page.goto('about:blank');
    await page.unroute('**/act');
    if (lands) await app.rt.act(thread.id, id, 'submit', posted, 1);
    await page.goto(`${app.origin}/#/t/${thread.id}`);
    await synced(page, app);
    await review.getByRole('radio', { name: 'Lines' }).click();
    await expect(review.getByText('My long careful comment', { exact: true }), 'once, as a draft or as sent').toHaveCount(1);
    await expect(review.locator('.status-tag.draft')).toHaveCount(lands ? 0 : 1);
  }
});

test('#2215 a send the server refused is a draft again after a reload, though an answer from elsewhere landed since', async ({ page }) => {
  const { thread, itemOf, tools } = room('Refused');
  const block = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nTwo.' };
  expect(tools.show_block({ block }).ok).toBe(true);
  await page.goto('about:blank');
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const { id } = itemOf('plan');
  const review = page.locator(`#main [data-key="${id}"]`);
  await review.getByRole('radio', { name: 'Lines' }).click();
  await review.getByRole('button', { name: 'Comment on line 2', exact: true }).click();
  await page.keyboard.type('Never landed.');
  allowPageError(page, /Failed to load resource/);
  await page.route('**/act', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Not now.' }) }));
  await review.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(review.getByText('Not now.')).toBeVisible();
  await page.goto('about:blank');
  await app.rt.act(thread.id, id, 'submit', { verdict: 'approve', comments: [] }, 1);
  await page.unroute('**/act');
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  await review.getByRole('radio', { name: 'Lines' }).click();
  await expect(review.locator('.rv-thread', { hasText: 'Never landed.' }).locator('.status-tag.draft')).toHaveCount(1);
});

test('#2215 a draft in the words of one already sent there is still a draft after a reload', async ({ page }) => {
  const { thread, itemOf, tools } = room('The same words');
  const block = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nTwo.' };
  expect(tools.show_block({ block }).ok).toBe(true);
  await page.goto('about:blank');
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const review = page.locator(`#main [data-key="${itemOf('plan').id}"]`);
  await review.getByRole('radio', { name: 'Lines' }).click();
  const on2 = async () => {
    await review.getByRole('button', { name: 'Comment on line 2', exact: true }).click();
    await page.keyboard.type('Typo.');
    await page.keyboard.press('Control+Enter');
  };
  const reply = async () => {
    await review
      .getByRole('button', { name: /^Reply in your thread on line 2/ })
      .first()
      .click();
    await page.keyboard.type('Please fix this.');
    await page.keyboard.press('Control+Enter');
  };
  const submit = async (/** @type {number} */ said) => {
    await review.getByRole('button', { name: 'Submit review', exact: true }).click();
    await expect.poll(() => itemOf('plan').block.threads?.flatMap((/** @type {any} */ t) => t.comments).length).toBe(said);
    await synced(page, app);
  };
  await on2();
  await submit(1);
  await reply();
  await submit(2);
  // The same words again, in the thread and on the line.
  await reply();
  await on2();
  const drafts = review.locator('.status-tag.draft');
  await expect(drafts).toHaveCount(2);
  await page.reload();
  await synced(page, app);
  await review.getByRole('radio', { name: 'Lines' }).click();
  await expect(drafts, 'neither was sent').toHaveCount(2);
});

test('#2215 a new revision starts at Comment after an approval, on an open page and after a reload; a verdict chosen since stays', async ({ page }) => {
  const { thread, itemOf, tools } = room('Verdict asked again');
  const block = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.' };
  expect(tools.show_block({ block }).ok).toBe(true);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const review = page.locator('#main .rv-box');
  const chosen = review.getByRole('radiogroup', { name: 'Verdict' }).locator('[aria-checked="true"]');
  const approve = async () => {
    await review.getByRole('radio', { name: 'Approve', exact: true }).click();
    await review.getByRole('button', { name: 'Submit review', exact: true }).click();
    await expect(review.locator('.answered-note')).toBeVisible();
    await expect(review.getByRole('radio', { name: 'Approve', exact: true }), 'the verdict that stands').toHaveAccessibleDescription(/^You approved revision/);
    await expect(chosen, 'and what’s next is a comment').toHaveText('Comment');
    await expect.poll(() => itemOf('plan').answer?.read).toBe(true);
  };
  const revise = async (/** @type {string} */ content) => {
    expect((await tools.update_block({ block: { ...block, content } })).ok).toBe(true);
    await synced(page, app);
  };
  await approve();
  await revise('One.\nTwo.');
  await expect(chosen, 'the person hasn’t approved this text').toHaveText('Comment');
  await expect(review.getByRole('radio', { name: 'Approve', exact: true })).toHaveAttribute('aria-disabled', 'false');
  await approve();
  await revise('One.\nTwo.\nThree.');
  await page.reload();
  await synced(page, app);
  await expect(chosen).toHaveText('Comment');
  // Chosen on this revision and not sent, it’s the person’s, whatever lands.
  await review.getByRole('radio', { name: 'Request changes', exact: true }).click();
  await revise('One.\nTwo.\nThree.\nFour.');
  await expect(chosen).toHaveText('Request changes');
});
