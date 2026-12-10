// #2156 (app/js/narrow-confirm.mjs, server/narrow-save.mjs): a save that narrows what an agent’s running work may do
// asks first. The page shows a confirm naming the work; “Keep the old setting” saves nothing, and “Save and stop the
// work” saves and stops the process. The live process is the server’s own record (Running.executions), with what the
// adapter gives it stood in for: the arguments it started with, those a turn would start with now, and what holds it.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('narrow-confirm', { demo: false });
  // A Claude Code agent, whose settings and permissions panel offer its mode and rules; its turns never run here.
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    capabilities: { liveProcess: true },
    async folderFor() {
      return app.root;
    },
    async deliver() {},
  });
  app.store.emit('project', { id: 'pr_narrow', name: 'Narrow', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** An agent whose process runs a background subagent past its turn, and a count of the Stops it got. */
function agentWithWork(/** @type {string} */ handle) {
  const { rt } = app;
  const p = rt.createPersona({ handle, backend: 'claude-code', permissionMode: 'bypass' });
  const t = rt.createThread({ projectId: 'pr_narrow', title: handle, personaIds: [p.id] });
  const se = arrange.agentIn(rt, t.id);
  const stops = { n: 0 };
  const execution = rt.running.openExecution(se.id);
  execution.outlived = true;
  Object.assign(execution.control, {
    // The process’s own grant, and the grant before the save and after it (narrow-save.mjs): Bypass to Auto narrows.
    grant: () => ({
      now: ['--permission-mode', 'bypassPermissions'],
      next: [
        ['--permission-mode', 'bypassPermissions'],
        ['--permission-mode', 'auto'],
      ],
    }),
    holding: () => ({ subagents: 1, looping: false }),
    stop: () => {
      stops.n++;
    },
  });
  return { p, t, se, stops };
}

const agentButton = (/** @type {any} */ page, /** @type {string} */ handle) =>
  page
    .locator('.rail .agent-row')
    .filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${handle}$`) }) })
    .locator('.agent-btn');
const confirmDialog = (/** @type {any} */ page) => page.getByRole('alertdialog', { name: 'Stop the running work?' });

test('#2156 in the agent’s settings, a narrowing save asks first; keeping the old setting saves nothing and says nothing was saved', async ({ page }) => {
  allowPageError(page, /status of 409/); // the server’s refusal the confirm answers, which the browser logs
  const { p, t, stops } = agentWithWork('keeper');
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await agentButton(page, 'keeper').click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('radiogroup', { name: 'Permissions' }).getByText('Auto (the harness judges)').click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  const dialog = confirmDialog(page);
  await expect(dialog).toContainText('Saving this stops @keeper’s running work in ‘keeper’: a background subagent.');
  await expect(dialog.getByRole('button', { name: 'Keep the old setting' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Keep the old setting' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.toast'), 'no “Saved”, and no failure').toHaveCount(0);
  expect(app.rt.s.personas[p.id].permissionMode, 'not saved').toBe('bypass');
  expect(stops.n).toBe(0);
});

test('#2156 in the permissions panel, removing a rule asks first; “Save and stop the work” removes it and stops the process', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { t, se, stops } = agentWithWork('stopper');
  app.store.emit('session.patch', { id: se.id, patch: { rules: { allow: ['Bash(ls)'], ask: [], deny: [] } } });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await page.locator('header.topbar #conversation-actions').click();
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Permissions…', exact: true }).click();
  const panel = page.locator('.dialog').filter({ has: page.locator('.perm-panel') });
  await panel.getByRole('button', { name: /^Remove the allow rule Bash\(ls\)/ }).click();
  await confirmDialog(page).getByRole('button', { name: 'Save and stop the work' }).click();
  await expect.poll(() => app.rt.store.pending.session(se.id).rules.allow, { message: 'removed' }).toEqual([]);
  expect(stops.n, 'stopped as Stop stops it').toBe(1);
});

test('#2156 in the permissions panel, keeping the old setting keeps the rule and reports nothing', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { t, se, stops } = agentWithWork('panelkeeper');
  app.store.emit('session.patch', { id: se.id, patch: { rules: { allow: ['Bash(ls)'], ask: [], deny: [] } } });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await page.locator('header.topbar #conversation-actions').click();
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Permissions…', exact: true }).click();
  const panel = page.locator('.dialog').filter({ has: page.locator('.perm-panel') });
  await panel.getByRole('button', { name: /^Remove the allow rule Bash\(ls\)/ }).click();
  await confirmDialog(page).getByRole('button', { name: 'Keep the old setting' }).click();
  await expect(confirmDialog(page)).toHaveCount(0);
  await expect(page.locator('.toast'), 'no failure').toHaveCount(0);
  await expect(panel.getByRole('button', { name: /^Remove the allow rule Bash\(ls\)/ }), 'the rule is still there').toHaveCount(1);
  expect(app.rt.store.pending.session(se.id).rules.allow).toEqual(['Bash(ls)']);
  expect(stops.n).toBe(0);
});
