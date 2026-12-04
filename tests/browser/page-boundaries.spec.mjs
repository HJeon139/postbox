// What one throw on the page stops (#2094), beside one item’s (item-boundary.spec.mjs). A part of the page that
// throws on a change doesn’t stop the parts after it from hearing it; and a view that can’t be drawn says so, in place
// of staying at “Loading Postbox…”.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

failOnPageErrors(test);

/** A Postbox of the test’s own, with one conversation of one agent: these tests store what breaks a whole page. */
async function oneRoom() {
  const app = await startPostbox('page-boundaries', { demo: false });
  app.store.emit('project', { id: 'pr_page', name: 'Page', folder: app.root });
  const t = app.rt.createThread({ projectId: 'pr_page', title: 'A room', personaIds: [app.rt.createPersona({ handle: 'reader' }).id] });
  return { app, t, se: arrange.agentIn(app.rt, t.id) };
}

test('a listener that throws on a change is logged, and the listeners after it still hear the change', async ({ page }) => {
  const { app, t } = await oneRoom();
  try {
    /** @type {string[]} */
    const logged = [];
    page.on('console', (m) => m.type() === 'error' && logged.push(m.text()));
    allowPageError(page, /couldn’t take the change “item.add”/, { times: 2 });
    await page.goto(`${app.origin}/#/t/${t.id}`);
    await synced(page, app);
    // One part that can’t take a new item, and one after it that counts the changes it hears.
    await page.evaluate(async () => {
      const { client } = await import('/app/js/client.mjs');
      const w = /** @type {any} */ (window);
      w.heardAfter = 0;
      client.on((/** @type {any} */ ch) => {
        if (ch.type === 'item.add') throw new Error('This part can’t take it.');
      });
      client.on((/** @type {any} */ ch) => {
        if (ch.type === 'item.add') w.heardAfter++;
      });
    });
    const first = arrange.post(app.rt, t.id, { kind: 'user', text: 'The first one.' });
    const second = arrange.post(app.rt, t.id, { kind: 'user', text: 'The second one.' });
    await synced(page, app);
    await expect(page.locator(`.transcript [data-key="${first.id}"]`)).toContainText('The first one.');
    await expect(page.locator(`.transcript [data-key="${second.id}"]`), 'the stream’s later events still apply').toContainText('The second one.');
    expect(await page.evaluate(() => /** @type {any} */ (window).heardAfter), 'the listener after it heard both').toBe(2);
    expect(logged.filter((l) => l.includes('couldn’t take the change “item.add”')).length, 'and the console heard of each throw').toBe(2);
  } finally {
    await page.close(); // before its Postbox stops, so the page doesn’t log its stream’s end
    await app.stop();
  }
});

test('a view that can’t be drawn says so, in place of “Loading Postbox…”', async ({ page }) => {
  const { app, t, se } = await oneRoom();
  try {
    // A stored session whose list of subagents holds a null: its ring, on every surface, can’t be drawn.
    app.store.emit('session.patch', { id: se.id, patch: { subagents: [null] } });
    allowPageError(page, /Postbox couldn’t show this page/);
    await page.goto(`${app.origin}/#/t/${t.id}`);
    await expect(page.getByRole('alert')).toContainText('Postbox couldn’t show this page');
    await expect(page.getByRole('alert'), 'with what to do').toContainText('Reload to try again.');
    await expect(page.locator('#root')).not.toContainText('Loading Postbox…');
  } finally {
    await page.close(); // before its Postbox stops, so the page doesn’t log its stream’s end
    await app.stop();
  }
});
