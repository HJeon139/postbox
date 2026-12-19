// #2145: sending a long draft can leave two replies streaming together. Follow their final layout after both finish.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { clearance, composerHeight, LONG, open, room, sixLines } from './composer-fixture.mjs';
import { failOnPageErrors, frames, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('composer-overlap');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

test('#2145: sending a six-line draft follows the newest of two overlapping replies', async ({ page }) => {
  const { rt, store } = app;
  const release = Promise.withResolvers();
  // Resolved after the first reply's last chunk: each chunk waits two of the page's frames, which took about 200 ms on
  // CI's WebKit, so a fixed 5 s poll for the turn's end could run out mid-stream (#2480).
  const streamed = Promise.withResolvers();
  arrange.withAdapter(rt, {
    name: 'claude-code',
    async folderFor() {
      return app.root;
    },
    async deliver(_session, _message, ctx) {
      ctx.text('First reply is streaming. ');
      await release.promise;
      // Resolved however the stream ends, so a broken one fails on the checks below, not on the test's timeout.
      try {
        for (const chunk of LONG(97).match(/\S+\s*/g) ?? []) {
          ctx.text(chunk);
          await frames(page);
        }
      } finally {
        streamed.resolve();
      }
    },
  });
  const persona = rt.createPersona({ handle: 'draft-reviewer', backend: 'claude-code' });
  const second = arrange.persona(rt, 'researcher');
  const { t, se } = room(app, 'Two replies after sending', persona.id);
  const text = LONG(98);
  try {
    await open(app, page, t, 1280);
    await sixLines(page);
    const grown = await composerHeight(page);
    await page.locator('#composer-input').press('Enter');
    await expect.poll(() => composerHeight(page)).toBeLessThan(grown - 60);
    const first = page.locator('#main .item').last();
    await expect(first).toContainText('First reply is streaming.');
    const item = arrange.post(rt, t.id, { kind: 'agent', personaId: second.id, handle: second.handle, text: '', status: 'streaming' });
    store.emit('item.text', { threadId: t.id, id: item.id, text: 'Second reply is streaming. ' });
    await expect(page.locator('#main .item .caret')).toHaveCount(2);
    release.resolve();
    for (const chunk of text.match(/\S+\s*/g) ?? []) {
      store.emit('item.text', { threadId: t.id, id: item.id, text: chunk });
      await frames(page);
    }
    arrange.setItem(rt, t.id, item.id, { status: 'done' });
  } finally {
    release.resolve();
  }
  await streamed.promise;
  await expect.poll(() => arrange.running(rt, se.id), { message: 'the first reply’s turn to end once it has streamed' }).toBe(false);
  await synced(page, app);
  await expect(page.locator('#main .item .caret')).toHaveCount(0);
  await expect(page.locator('#main .item').last()).toContainText(text);
  await settled(page);
  expect(await clearance(page), 'the newest reply ends above the composer').toBeGreaterThanOrEqual(0);
});
