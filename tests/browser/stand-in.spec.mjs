// The stand-in for the person (#2590; designs/architecture/stand-in.md): the person turns it on in the room’s form, and
// a card that waited on them an hour shows answered as the stand-in’s, never in their voice, with its reasons under Why.

import { expect, test } from '@playwright/test';
import { checkStandIn } from '../../server/stand-in.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('stand-in');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const HOUR = 3600_000;

/** A model whose one answer picks SQLite, judging that nothing the person said bears on the card. */
const scriptedModel = () =>
  /** @type {any} */ ({
    list: async () => ({ models: [] }),
    tries: {
      ask: async () => ({
        text: JSON.stringify({
          decision: 'answer',
          selected: ['b'],
          why: 'They asked for a quick start.',
          intent: { judgment: 'none', why: 'Nothing they said bears on it.' },
          evidence: ['“CSV first”'],
        }),
      }),
    },
  });

test('the person turns the stand-in on in the room’s form, and its answer shows as its own, with its reasons', async ({ page }) => {
  const persona = app.rt.createPersona({ handle: 'builder' });
  const t = app.rt.createThread({ projectId: Object.values(app.store.state.projects)[0].id, title: 'Export', personaIds: [persona.id] });
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('tab', { name: 'Rooms' }).click();
  await dialog.getByRole('option', { name: /Export/ }).click();
  await dialog.getByRole('button', { name: 'Edit Export', exact: true }).click();
  const box = dialog.getByRole('checkbox', { name: 'Stand in for me after an hour away' });
  await expect(box).toHaveAttribute('aria-checked', 'false');
  await box.click();
  await expect.poll(() => app.store.state.threads[t.id].standIn).toBe(true);
  await page.keyboard.press('Escape');

  const [se] = arrange.sessionsIn(app.rt, t.id);
  app.rt.adapters.models = scriptedModel();
  const asked = arrange.post(app.rt, t.id, { kind: 'user', text: 'Build the export, CSV first.' });
  arrange.setItem(app.rt, t.id, asked.id, { at: Date.now() - 2 * HOUR });
  const block = {
    id: 'db',
    type: 'choice',
    version: 1,
    prompt: 'Which store?',
    fallback: 'Which store?',
    options: [
      { id: 'a', label: 'Postgres' },
      { id: 'b', label: 'SQLite' },
    ],
  };
  const card = arrange.post(app.rt, t.id, { kind: 'block', sessionId: se.id, handle: 'builder', valid: true, block });
  arrange.setSession(app.rt, se.id, { needs: { kind: 'block', itemId: card.id, text: 'Which store?' }, state: 'needs' });
  await Promise.all(checkStandIn(app.rt, Date.now() + 2 * HOUR, { after: HOUR }));

  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const line = page.locator('.stand-in-line');
  await expect(line).toContainText('Stand-in, for you after 2 h waiting, answered @builder’s card “Which store?”: SQLite');
  await line.getByText('Why', { exact: true }).click();
  await expect(line).toContainText('They asked for a quick start.');
  await expect(line).toContainText('You can tell @builder otherwise.');
  const voice = page.locator('.turn.stand-in .voice');
  await expect(voice).toContainText('Stand-in, for you: ');
  await expect(page.locator('.turn.me .voice', { hasText: 'Stand-in' })).toHaveCount(0);
  await settled(page);
});
