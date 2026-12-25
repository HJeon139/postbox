// #2726, on a host: a reply whose turn ran on a host is drawn again whole when how it stands there changes (Resume goes
// once it’s resumed, thread-host.mjs). A press on Copy link in it that’s down when that lands still clicks: the redraw
// waits for the press to end. On the seeded room of tests/browser/remote-turns.mjs.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, synced } from './postbox.mjs';
import { startRemoteTurns } from './remote-turns.mjs';

/** @type {Awaited<ReturnType<typeof startRemoteTurns>>} */
let s;
test.beforeAll(async () => {
  s = await startRemoteTurns('reply-press-host');
});
test.afterAll(async () => s?.app.stop());
failOnPageErrors(test);

test('#2726 a press on Copy link in a host’s reply that’s down as its turn there is resumed still clicks', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(`${s.app.origin}/#/t/${s.room.id}`);
  await synced(page, s.app);
  const reply = page.locator(`[data-key="${s.items.signin.id}"]`);
  const resume = reply.getByRole('button', { name: /^Resume / });
  await expect(resume).toBeVisible();
  const copy = reply.getByRole('button', { name: 'Copy link' });
  await copy.scrollIntoViewIfNeeded();
  await copy.hover();
  await page.mouse.down();
  const was = s.app.store.state.sessions[s.ses.coder.id].remoteTurn;
  arrange.setSession(s.app.rt, s.ses.coder.id, { remoteTurn: { ...was, resume: null } });
  await synced(page, s.app);
  await frames(page);
  await expect.soft(resume, 'Resume, while the press is down').toBeVisible();
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()), { message: 'the click landed: the link is copied' })
    .toContain(s.items.signin.id);
  await expect(resume, 'Resume gone, once the press ended').toHaveCount(0);
});
