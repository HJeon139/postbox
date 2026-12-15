// #212: an agent amends its own message. The message shows the new text, marked as edited by the agent with the reason;
// opening it shows a diff and what the message said before; and the conversation gets a line of its own.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('amend-message');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

test('#212: an amended message shows it was edited, why, a diff and the original, and the room gets a line', async ({ page }) => {
  const { rt } = app;
  const projectId = Object.values(rt.store.state.projects)[0].id;
  const t = rt.createThread({ projectId, title: 'Amend', personaIds: [arrange.persona(rt, 'researcher').id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const said = arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, handle: se.handle, status: 'done', text: 'The answer is 42.\n\nTry it first.' });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  const row = page.locator(`.transcript > [data-key="${said.id}"]`);
  await expect(row).toContainText('The answer is 42.');
  await expect(row.locator('details.amended'), 'an unedited message shows no mark').toHaveCount(0);

  const r = rt.toolsFor(se.id).amend_message({ id: said.id, text: 'Try it first.', reason: 'The answer showed above its question.' });
  expect(r.ok, r.message).toBe(true);
  await synced(page, app);

  await expect(row.locator('.md'), 'the message reads as corrected').not.toContainText('The answer is 42.');
  await expect(row.locator('.md')).toContainText('Try it first.');
  const mark = row.locator('details.amended');
  await expect(mark.locator(':scope > summary')).toContainText('Edited by the agent');
  await expect(mark.locator(':scope > summary')).toContainText('The answer showed above its question.');
  await mark.locator(':scope > summary').click();
  await expect(mark.locator('.amend-del').first(), 'the diff shows what went').toContainText('The answer is 42.');
  await mark.locator('details.amended-was summary').first().click();
  await expect(mark.locator('details.amended-was pre')).toContainText('The answer is 42.');
  await expect(page.locator('.transcript .sys-line', { hasText: 'edited a message: The answer showed above its question.' })).toBeVisible();
});
