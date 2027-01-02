// How much disk Postbox uses (#2230; the owner, 1 January 2027: “No warning. A line in Settings shows how much disk
// space Postbox uses and how much is free.”): one read-only line in Settings › Backends, among what this computer has.
// It counts the data folder, worktrees included, and says what the disk holding it has free. At 1280 and 375 px,
// with axe.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { audit, SIZES } from './hosts.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { expectTidyText } from './text-layout.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** A file of known size in the data folder, so the line has at least this much to count. */
const WRITTEN = 5_000_000;
test.beforeAll(async () => {
  app = await startPostbox('settings-disk');
  writeFileSync(join(app.root, 'data', 'known-size'), Buffer.alloc(WRITTEN, 7));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const UNITS = { bytes: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };
const SIZE = '(\\d+(?:\\.\\d)?) (bytes|KB|MB|GB|TB)';
const LINE = new RegExp(`^Postbox uses ${SIZE} · ${SIZE} free$`);

for (const { width, use } of SIZES)
  test.describe(`at ${width} px`, () => {
    test.use(use);

    test('#2230 Settings › Backends says how much disk Postbox uses and how much is free', async ({ page }) => {
      await page.goto(`${app.origin}/`);
      await synced(page, app);
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await settings.getByRole('tab', { name: 'Backends' }).click();

      const disk = settings.locator('dd[data-disk]');
      await expect(disk, 'the line, once the data folder is measured').toHaveText(LINE);
      await expect.soft(settings.getByRole('term').filter({ hasText: /^Disk$/ }), 'named “Disk”, among what this computer has').toHaveCount(1);
      const [, used, usedUnit, free, freeUnit] = /** @type {RegExpMatchArray} */ (String(await disk.textContent()).match(LINE));
      expect.soft(Number(used) * UNITS[usedUnit], 'it counts the file put in the data folder').toBeGreaterThanOrEqual(WRITTEN * 0.99);
      expect.soft(Number(free) * UNITS[freeUnit], 'and the disk has some room').toBeGreaterThan(0);
      await expect.soft(settings.getByRole('button', { name: /disk/i }), 'it’s a line, with no control').toHaveCount(0);
      await expectTidyText(page, `Backends at ${width} px`);
      await audit(page, `Backends with the disk line at ${width} px`);
    });
  });
