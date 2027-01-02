// A host can report a sandbox restriction, but only local advice supplies commands to copy (#2888).

import { expect, test } from '@playwright/test';
import { usernsAdvice } from '../../shared/host-userns.mjs';
import { audit, card, freshHost, openHosts, SIZES, startHosts } from './hosts.mjs';
import { failOnPageErrors } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-userns'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const NAME = 'build.example.com';

/** @param {import('@playwright/test').Page} page @param {boolean} uncertain */
async function restrictedNamespaces(page, uncertain) {
  const id = freshHost(app, fake, NAME);
  const codes = uncertain ? ['userns-codex-uncertain', 'userns-antigravity-uncertain'] : ['userns-codex', 'userns-antigravity'];
  const welcome = {
    version: 2,
    harnesses: [
      { name: 'codex', path: '/remote/bin/codex' },
      { name: 'antigravity-cli', path: '/remote/bin/agy' },
    ],
    problems: codes.map((code) => ({ code, message: 'Run `remote-command` instead.' })),
  };
  fake.set(id, { state: 'connected', welcome });
  await openHosts(page, app);
  const c = card(page, NAME);
  for (const state of ['Connected', 'Disconnected']) {
    if (state === 'Disconnected') fake.set(id, { state: 'disconnected', welcome });
    await expect(c.locator('.status-tag')).toHaveText(state);
    await audit(page, `${state} host with AppArmor advice`);
    for (const code of codes) {
      const problem = c.locator(`.ho-problem[data-code="${code}"]`);
      const advice = usernsAdvice(code);
      await expect(problem).toBeVisible();
      expect(await problem.textContent()).not.toContain('remote-command');
      if (uncertain) {
        await expect(problem).toHaveText(advice.reason);
        await expect(problem.locator('.ho-cmd, button')).toHaveCount(0);
        continue;
      }
      await expect(problem.locator('b, p, .ho-cmd code')).toHaveText([advice.reason, /you decide.*\/bin\/sh.*administrator/i, advice.command, advice.broader]);
      await expect(problem.locator('.ho-cmd code')).toHaveCSS('white-space', 'pre-wrap');
      // Capture the exact text without putting a privileged command on the person’s clipboard.
      await page.evaluate(() => {
        let copied = '';
        navigator.clipboard.writeText = async (text) => {
          copied = text;
        };
        navigator.clipboard.readText = async () => copied;
      });
      await problem.getByRole('button', { name: /^Copy / }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(advice.command);
    }
  }
}

for (const { width, use } of SIZES)
  test.describe(`at ${width} px`, () => {
    test.use(use);

    test('#2888 the host card copies only local AppArmor commands, even after disconnecting', ({ page }) => restrictedNamespaces(page, false));
    test('#2888 an uncertain profile shows local advice without a script', ({ page }) => restrictedNamespaces(page, true));
  });
