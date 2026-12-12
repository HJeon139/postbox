// #2215: what an answered review keeps on the page: its standing verdict after a reload, no draft of a comment that was
// already sent, and its app, which holds the person’s marks, however far off screen it is.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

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
  const itemOf = (/** @type {string} */ id) => store.items(thread.id).find((/** @type {any} */ i) => i.kind === 'block' && i.block.id === id);
  return { thread, itemOf, tools: rt.toolsFor(arrange.agentIn(rt, thread.id).id) };
}

test('#2215 after a reload, an answered review keeps its verdict chosen and drafts nothing it already sent', async ({ page }) => {
  const { thread, itemOf, tools } = room('Standing verdict');
  const block = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nTwo.' };
  expect(tools.show_block({ block }).ok).toBe(true);
  const { id } = itemOf('plan');
  app.rt.act(thread.id, id, 'submit', { verdict: 'request_changes', comments: [{ line: 2, text: 'Already sent.' }] }, 1);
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
        on: block.content,
      }),
    ],
  );
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const review = page.locator(`#main [data-key="${id}"]`);
  await expect(review.getByRole('radio', { name: 'Request changes', exact: true }), 'the verdict that stands').toHaveAttribute('aria-checked', 'true');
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
  app.rt.act(thread.id, itemOf('rv-far').id, 'submit', { verdict: 'approve', comments: [], shownVersion: 1 }, 1);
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
