// What a live process writes between its turns, while only its background work runs, sits under a sender line of its
// own, “@agent, from background work”, beside the turn whose period it is (#2146; designs/architecture/
// background-processes.md, “Writes between turns”). The turn’s own reply keeps its line as it was.

import { expect, test } from '@playwright/test';
import { periodId } from '../../shared/background-period.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('background-period-line');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

for (const width of [375, 1280])
  test(`a background period’s block has its own sender line, from background work (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { rt, store } = app;
    const researcher = Object.values(store.state.personas).find((p) => p.handle === 'researcher');
    const t = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title: `Background ${width}`, personaIds: [researcher.id] });
    const [se] = arrange.sessionsIn(rt, t.id);
    const by = { sessionId: se.id, personaId: se.personaId, handle: se.handle };
    const turnId = `tu_bg_${width}`;
    const reply = arrange.post(rt, t.id, { kind: 'agent', ...by, turnId, text: 'Started the sweep in the background.', status: 'done' });
    const steps = [{ id: 's1', label: 'Sweep the shelf', state: 'running' }];
    const block = { id: 'bk_sweep', type: 'progress', version: 1, title: 'Sweep', fallback: 'Sweep', steps };
    const shown = arrange.post(rt, t.id, { kind: 'block', ...by, turnId: periodId(turnId), valid: true, block, answered: false });
    await page.goto(`${app.origin}/#/t/${t.id}`);
    await synced(page, app);
    const line = page.locator(`#main [data-key="${shown.id}"] .who`);
    await expect(line).toBeVisible();
    await expect(line).toContainText('researcher');
    await expect(line.locator('.via')).toHaveText('from background work');
    const own = page.locator(`#main [data-key="${reply.id}"] .who`);
    await expect(own).toBeVisible();
    await expect(own.locator('.via')).toHaveCount(0);
  });
