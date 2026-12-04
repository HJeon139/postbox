// A stored step with no label (#2091). A reply can hold a step of only an id: a patch that reached the store before the
// step itself did, which a crash left that way, and the restart’s fold then stripped. The page read every step’s label
// without checking, so one such step stopped the whole page at “Loading Postbox…”. The page draws the reply’s real
// steps and leaves that one out.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('step-without-label', { demo: false });
  app.store.emit('project', { id: 'pr_step', name: 'Steps', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('#2091 a reply that holds a step with no label still draws, with its real steps', async ({ page }) => {
  const { rt } = app;
  const t = rt.createThread({ projectId: 'pr_step', title: 'A step with no label', personaIds: [rt.createPersona({ handle: 'reader' }).id] });
  const se = arrange.agentIn(rt, t.id);
  const steps = [
    { id: 'rd_1', label: 'Read notes.md', state: 'done', ms: 12 },
    { id: 'left_by_a_crash' },
    { id: 'rd_2', label: 'Read plan.md', state: 'done', ms: 9 },
  ];
  const reply = arrange.post(rt, t.id, {
    kind: 'agent',
    sessionId: se.id,
    personaId: se.personaId,
    handle: se.handle,
    status: 'done',
    text: 'Both files say the same.',
    activity: { steps },
  });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const item = page.locator(`.transcript [data-key="${reply.id}"]`);
  await expect(item, 'the conversation draws').toContainText('Both files say the same.');
  const list = item.locator('details.activity');
  await expect(list.locator('summary'), 'the step with no label isn’t counted').toContainText('Used 2 tools');
  await list.locator('summary').click();
  await expect(list.locator('ul.steps > li'), 'and isn’t drawn').toHaveCount(2);
});
