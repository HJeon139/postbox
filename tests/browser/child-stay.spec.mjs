// A temporary agent that stays after its result (server/child-stay.mjs; designs/architecture/child-sessions.md, “A child
// that stays”), as the page shows it: still under the agent that started it, its row saying since when it’s idle, with
// End in place of Stop, and its line that it finished and stays for questions.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room;
let started = false;

test.beforeAll(async () => {
  app = await startPostbox('child-stay');
  const folder = tempDir('pb-child-stay-'); // not a repository: worktrees are tests/process/child-stay.test.mjs’s
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async folderFor() {
      return folder;
    },
    async deliver(_session, _message, ctx) {
      if (ctx.persona.child) return ctx.text('The design holds.');
      if (started) return ctx.text('Thanks.'); // its result wakes the indexer, which starts no other
      started = true;
      await ctx.tools.start_agent({ task: 'Review the design, then stay for questions.', stay: true });
      return ctx.text('On it.');
    },
  });
  room = Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.title === 'Index planning');
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);

test('a staying child stays under its starter after its result, idle, and its line says it stays', async ({ page }) => {
  const indexer = arrange.agentIn(app.rt, room.id, 'indexer');
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  app.rt.turnService.run(indexer.id, { kind: 'user', text: 'Go' });
  const child = () => Object.values(app.store.state.personas).find((/** @type {any} */ p) => p.child?.resulted);
  await expect.poll(() => Boolean(child())).toBe(true);
  const name = /** @type {any} */ (child()).handle;
  const row = page.locator('.agents-sec li.agent-row.child').filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row).toContainText(/Idle since \d/);
  // Whole at the sidebar’s width: a longer “Stays · idle since 9:14 AM” was cut to “Stays · idle sinc…”.
  expect(await row.locator('.wait-line').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  // Idle, it has no turn to stop: its button ends it, and says so.
  await expect(row.getByRole('button', { name: `End ${name}` })).toHaveText('End');
  // Beside Select’s box, the time wraps rather than being cut to “Idle since 7:10…”.
  await page.locator('.agents-sec').getByRole('button', { name: 'Select' }).click();
  await expect(page.getByRole('checkbox', { name: `Select ${name}` })).toBeVisible();
  expect(await row.locator('.wait-line').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.locator('.agents-sec').getByRole('button', { name: 'Done' }).click();
  await page.locator('a.replies').last().click();
  await expect(page.locator('aside.sidepanel .sys-line').filter({ hasText: name })).toHaveText(`indexer started ${name} · finished, and stays for questions`);
});
