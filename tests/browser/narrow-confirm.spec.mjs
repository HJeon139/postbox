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
  app.store.emit('project', { id: 'pr_narrow', name: 'Narrow', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** An agent whose process runs a background subagent past its turn, and a count of the Stops it got. */
function agentWithWork(/** @type {string} */ handle) {
  const { rt } = app;
  const p = rt.createPersona({ handle, permissionMode: 'bypass' });
  const t = rt.createThread({ projectId: 'pr_narrow', title: handle, personaIds: [p.id] });
  const se = arrange.agentIn(rt, t.id);
  const stops = { n: 0 };
  const execution = rt.running.openExecution(se.id);
  execution.outlived = true;
  Object.assign(execution.control, {
    grant: () => ({ now: ['--permission-mode', 'bypassPermissions'], next: ['--permission-mode', 'auto'] }),
    holding: () => ({ subagents: 1, looping: false }),
    stop: () => {
      stops.n++;
    },
  });
  return { p, t, se, stops };
}

/** The page saves the agent’s mode as Auto through api(), as the settings controls do. @param {any} page @param {string} id */
const saveAuto = (page, id) => {
  allowPageError(page, /status of 409/); // the server’s refusal the confirm answers, which the browser logs
  const save = (/** @type {string} */ pid) => import('/app/js/client.mjs').then((m) => m.api(`/api/personas/${pid}`, { permissionMode: 'auto' }, 'PATCH'));
  return page.evaluate(save, id);
};

test('#2156 a narrowing save asks first; keeping the old setting saves nothing and stops nothing', async ({ page }) => {
  const { p, t, stops } = agentWithWork('keeper');
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const saved = saveAuto(page, p.id);
  const dialog = page.getByRole('alertdialog', { name: 'Stop the running work?' });
  await expect(dialog).toContainText('Saving this stops @keeper’s running work: a background subagent.');
  await expect(dialog.getByRole('button', { name: 'Keep the old setting' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Keep the old setting' }).click();
  await saved;
  await expect(dialog).toHaveCount(0);
  expect(app.rt.s.personas[p.id].permissionMode, 'not saved').toBe('bypass');
  expect(stops.n).toBe(0);
});

test('#2156 “Save and stop the work” saves the setting and stops the process', async ({ page }) => {
  const { p, t, stops } = agentWithWork('stopper');
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const saved = saveAuto(page, p.id);
  const dialog = page.getByRole('alertdialog', { name: 'Stop the running work?' });
  await dialog.getByRole('button', { name: 'Save and stop the work' }).click();
  await saved;
  await expect.poll(() => app.rt.store.pending.persona(p.id).permissionMode, { message: 'saved' }).toBe('auto');
  expect(stops.n, 'stopped as Stop stops it').toBe(1);
});
