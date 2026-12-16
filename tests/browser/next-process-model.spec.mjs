// #1975, slice 2, part 2b-iii (#2119): while an agent’s process still runs its work past its turn, a changed model
// waits for that process to exit. Its row names the next process’s model, and doesn’t say “not” the model you set.

import { expect, test } from '@playwright/test';
import { endLiveProcess } from '../../server/live-stop.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('next-process-model', { demo: false });
  arrange.withAdapter(app.rt, { name: 'claude-code', async deliver() {} });
  app.store.emit('project', { id: 'pr_next', name: 'Next', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const row = (/** @type {any} */ page, /** @type {string} */ handle) =>
  page
    .locator('.rail .agent-row')
    .filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${handle}$`) }) })
    .locator('.agent-btn');

test('#1975 an agent whose model changed while its process runs on shows the new one as next, then the new one at the exit', async ({ page }) => {
  const p = app.rt.createPersona({ handle: 'runner', backend: 'claude-code', model: 'claude-opus-5-5', effort: 'medium' });
  const t = app.rt.createThread({ projectId: 'pr_next', title: 'Next', personaIds: [p.id] });
  const se = arrange.agentIn(app.rt, t.id);
  // Its last turn answered with Opus, and its process runs on with it (live-process.mjs sets liveProcess so).
  arrange.setSession(app.rt, se.id, { lastModel: 'claude-opus-5-5', lastEffort: 'medium', liveProcess: { model: 'claude-opus-5-5', effort: 'medium' } });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(row(page, 'runner')).toHaveText(/^runner · Opus 5\.5 · .* medium effort$/);
  // The person changes the model, as the settings sheet saves it.
  app.rt.updatePersona(p.id, { model: 'claude-sonnet-5-5' });
  await expect(row(page, 'runner')).toHaveText(/Opus 5\.5, Sonnet 5\.5 next · medium effort$/);
  // The process exits: the next turn runs the new model, and the row says so.
  endLiveProcess(app.rt, se.id);
  await expect(row(page, 'runner')).toHaveText(/^runner · Sonnet 5\.5 · .* medium effort$/);
});
