// This spec checks that a picture an agent made and opened in its turn shows under its reply, once, as a thumbnail that
// opens by keyboard, without the page being reloaded (server/opened-pictures.mjs).

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createStreamMapper } from '../../server/adapters/claude-stream.mjs';
import * as arrange from '../arrange.mjs';
import { png } from '../png.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

const BYTES = png(1000, 700);

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('opened-pictures');
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    async folderFor() {
      return app.root;
    },
    async deliver(/** @type {any} */ session, /** @type {any} */ _message, /** @type {any} */ ctx) {
      const path = join(app.root, 'page.png');
      const m = createStreamMapper(ctx);
      ctx.picturesTold();
      const command = `shot --screenshot=${path} page.html`;
      m.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_shot', name: 'Bash', input: { command } }] } });
      writeFileSync(path, BYTES);
      const source = { type: 'base64', media_type: 'image/png', data: BYTES.toString('base64') };
      m.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_look', name: 'Read', input: { file_path: path } }] } });
      m.push({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_look', content: [{ type: 'image', source }] }] } });
      // An agent writes its reply well after the picture is stored.
      await expect.poll(() => arrange.liveTurn(app.rt, session.id)?.openedPictures?.size).toBe(1);
      ctx.text('The dot is red now.');
    },
  });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

test('a picture the agent opened shows under its reply as it arrives, and its link works by keyboard', async ({ page }) => {
  const { rt } = app;
  const persona = rt.createPersona({ handle: 'looker', backend: 'claude-code' });
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title: 'Look at the page', personaIds: [persona.id] });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  rt.sendMessage(t.id, { text: 'Make the dot red.' });
  const reply = page.locator('.col.turn').filter({ hasText: 'The dot is red now.' });
  const picture = reply.getByRole('link', { name: /^page\.png/ });
  await expect(picture).toHaveCount(1);
  await expect.poll(() => picture.locator('img').evaluate((/** @type {HTMLImageElement} */ el) => el.naturalWidth)).toBe(1000);
  await picture.focus();
  await expect(picture).toBeFocused();
  await expect(picture).toHaveAttribute('href', /^\/api\/files\//);
});
