// Stored records in shapes the page didn’t expect, outside any one item (#2094): each of these, alone in the store,
// left every conversation it touched at “Loading Postbox…”. The page now reads each as what it is: a persona with no
// handle has none to mention, a conversation with no list of members has none, a session whose subagents is null has
// none, and a quota report with no windows has no bar.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

failOnPageErrors(test);

/** @typedef {{ app: Awaited<ReturnType<typeof startPostbox>>, t: any, se: any }} Room */

/** What’s stored, and the conversation to open, if not the room’s own. @type {[string, (r: Room) => string | undefined][]} */
const STORED = [
  ['a persona with no handle', ({ app }) => void app.store.emit('persona', { id: 'p_bare', name: 'No handle' })],
  [
    'a conversation with no list of members',
    ({ app }) => {
      app.store.emit('thread', { id: 't_bare', projectId: 'pr_shapes', title: 'No members' });
      arrange.post(app.rt, 't_bare', { kind: 'user', text: 'Hello, @reader.' });
      return 't_bare';
    },
  ],
  ['a session whose subagents is null', ({ app, se }) => void app.store.emit('session.patch', { id: se.id, patch: { subagents: null } })],
  ['a quota report with no windows', ({ app }) => void app.store.emit('quota', { id: 'mock', backend: 'mock', status: 'ok' })],
];

for (const [name, store] of STORED) {
  test(`a conversation opens, with its composer, when the store holds ${name}`, async ({ page }) => {
    const app = await startPostbox('stored-shapes', { demo: false });
    try {
      app.store.emit('project', { id: 'pr_shapes', name: 'Shapes', folder: app.root });
      const t = app.rt.createThread({ projectId: 'pr_shapes', title: 'A room', personaIds: [app.rt.createPersona({ handle: 'reader' }).id] });
      const se = arrange.agentIn(app.rt, t.id);
      arrange.post(app.rt, t.id, { kind: 'user', text: 'Hello, @reader.' });
      arrange.post(app.rt, t.id, { kind: 'agent', status: 'done', handle: 'reader', sessionId: se.id, personaId: se.personaId, text: 'Hello.' });
      const open = store({ app, t, se }) ?? t.id;
      await page.goto(`${app.origin}/#/t/${open}`);
      await synced(page, app);
      await expect(page.locator('.transcript'), 'the conversation draws').toContainText('Hello, @reader.');
      await expect(page.getByRole('textbox', { name: /message/i }).first(), 'with its composer').toBeVisible();
    } finally {
      await page.close(); // before its Postbox stops, so the page doesn’t log its stream’s end
      await app.stop();
    }
  });
}
