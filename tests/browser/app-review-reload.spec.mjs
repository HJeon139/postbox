// An app above an app review still hears its messages after a reload: releaseApps() no longer drops its frame’s record
// while the transcript is still being built off the page (#930). The app is scrolled into view before its size is
// checked, since Chromium throttles a cross-origin frame’s rendering while it’s off screen.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

const TALL = '<main style="padding:12px"><button id="b" type="button" style="display:block;width:100%;height:160px">Big</button></main>';
/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('app-review-reload');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('#930 an app above an open app review still loads after a reload', async ({ page }) => {
  const { rt } = app;
  const t = rt.createThread({
    projectId: Object.values(rt.store.state.projects)[0].id,
    title: 'Review reload',
    personaIds: [arrange.persona(rt, 'librarian').id],
  });
  const tools = rt.toolsFor(arrange.agentIn(rt, t.id).id);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const show = async (title) => {
    const id = `${title.toLowerCase()}-${t.id}`;
    tools.show_app({ id, title, code: TALL, permissions: [] });
    await expect.poll(() => rt.store.state.apps[id]?.check.status, { timeout: 15_000 }).toMatch(/^(passed|note)$/);
    return id;
  };
  await show('Above');
  const reviewed = await show('Reviewed');
  tools.show_block({ block: { id: 'rv1', type: 'review', version: 1, title: 'Reviewed', fallback: 'Review the app.', format: 'app', appId: reviewed } });
  await synced(page, app);
  await expect(page.locator('iframe.app-iframe[title="Above"]')).toHaveAttribute('data-sized', '1');
  await page.reload();
  await synced(page, app);
  await settled(page);
  await expect(page.locator('.rv-box iframe.app-iframe')).toHaveAttribute('data-sized', '1');
  const above = page.locator('.app-holder iframe.app-iframe[title="Above"]');
  await above.scrollIntoViewIfNeeded();
  await expect(above, 'the app above the review loads (its messages are heard)').toHaveAttribute('data-sized', '1', { timeout: 8000 });
});
