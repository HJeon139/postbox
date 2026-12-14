// A review that changed format, between an app and a text (#2217, row 6.25 of designs/review-cases.md): a comment opened
// again has no place in the new one, so it’s drawn above the draft, with what it was on, and answered there.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { reviewIn } from '../review-item.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { expectTidyText } from './text-layout.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('review-format-change');
  arrange.withAdapter(app.rt, { name: 'mock', async deliver() {} });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const REGION = { x: 10, y: 10, w: 120, h: 40, width: 600, height: 300, version: 1 };

/** A review on the page, first of one format, and then of the other. @param {import('@playwright/test').Page} page @param {'app' | 'markdown'} first */
async function changed(page, first) {
  const { rt, store } = app;
  const personaIds = ['researcher', 'critic'].map((h) => arrange.persona(rt, h).id);
  const thread = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title: `From ${first}`, personaIds });
  const [author, critic] = ['researcher', 'critic'].map((h) => rt.toolsFor(arrange.agentIn(rt, thread.id, h).id));
  const id = `tally-${first}`;
  expect(author.show_app({ id, title: 'Tally', code: '<main><h1>Tally</h1><p>One</p></main>' }).ok).toBe(true);
  const shared = { id: `rv-${first}`, type: 'review', version: 1, title: 'The tally', fallback: 'The tally' };
  const blocks = {
    app: { ...shared, format: 'app', appId: id },
    markdown: { ...shared, format: 'markdown', content: '# Tally\n\nCount each vote once.\n\nThen publish it.' },
  };
  const then = first === 'app' ? 'markdown' : 'app';
  const item = () => reviewIn(rt, thread.id, shared.id);
  const review = async (/** @type {any[]} */ comments) => {
    const r = await critic.review_block({ blockId: shared.id, revision: item().revision ?? 1, comments });
    expect(r.ok, r.message).toBe(true);
  };
  expect(author.show_block({ block: blocks[first] }).ok).toBe(true);
  await review(
    first === 'app' ? [{ anchor: 'region 1', region: REGION, text: 'This heading is too dark.' }] : [{ line: 3, text: 'Once a person, or once a day?' }],
  );
  const { message, ok } = await author.update_block({ block: blocks[then] });
  expect(ok, message).toBe(true);
  await review([{ threadId: 'critic-1', text: 'Still open for me.' }]);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  return { item, block: page.locator(`#main [data-key="${item().id}"]`) };
}

for (const [first, place, was, body] of /** @type {const} */ ([
  ['app', 'region 1', [], '.rv-preview'],
  ['markdown', 'line 3 of revision 1', ['Count each vote once.'], '.app-review-wrap'],
]))
  for (const width of [1440, 375])
    test(`6.25 a comment opened again after its review stopped being ${first === 'app' ? 'an app’s' : 'a text’s'} is drawn above the draft, at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const { item, block } = await changed(page, first);
      const thread = block.locator('.rv-bare .rv-thread');
      await expect(thread).toHaveCount(1);
      await expect(block.locator('.rv-thread'), 'and nowhere else').toHaveCount(1);
      await expect(thread).toContainText('Open');
      await expect(thread).toContainText(place);
      await thread.locator('.rv-one').click();
      await expect(thread.locator('.rv-old')).toHaveText([...was]);
      await expect(thread).toContainText('Still open for me.');
      const [above, draft] = [await thread.boundingBox(), await block.locator(body).first().boundingBox()];
      expect((above?.y ?? 0) + (above?.height ?? 0)).toBeLessThanOrEqual(draft?.y ?? 0);
      await expectTidyText(page);
      // It’s answered and settled there, as any.
      await thread.getByRole('button', { name: /^Resolve / }).click();
      await expect.poll(() => item().block.threads[0].status).toBe('resolved');
    });
