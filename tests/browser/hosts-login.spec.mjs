// What a host’s settings say of its login shell (#474, app/js/hosts-login.mjs): which CLIs were found through it, so the
// person knows it’s the copy their terminal there runs, and why its PATH wasn’t used. With a fake host manager
// (tests/browser/hosts.mjs), so nothing connects to a host.

import { expect, test } from '@playwright/test';
import { audit, card, freshHost, openHosts, SIZES, startHosts } from './hosts.mjs';
import { failOnPageErrors } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-login'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const NAME = 'build.example.com';
const THROUGH = ', found through your login shell';

/** The host’s card, with what its daemon said as it connected. @param {import('@playwright/test').Page} page @param {any} said */
async function connected(page, said) {
  const id = freshHost(app, fake, NAME);
  await openHosts(page, app);
  const welcome = { version: 2, home: '/home/user', node: { path: '/usr/bin/node', version: 'v22.11.0' }, problems: [], turns: [], ...said };
  fake.set(id, { state: 'connected', lastHeard: Date.now(), welcome });
  return card(page, NAME);
}

for (const { width, use } of SIZES)
  test.describe(`at ${width} px`, () => {
    test.use(use);

    test('#474 a CLI found through the login shell says so, and one found elsewhere or configured doesn’t', async ({ page }) => {
      const harnesses = [
        { name: 'claude-code', path: '/opt/tools/bin/claude', version: '2.1.300', looked: ['/opt/tools/bin/claude'], fromLogin: 1 },
        { name: 'kiro-cli', path: '/usr/bin/kiro-cli', version: '1.0.0', looked: ['/opt/tools/bin/kiro-cli', '/usr/bin/kiro-cli'], fromLogin: 1 },
        { name: 'codex', path: '/srv/codex', version: '0.9.0', looked: ['/srv/codex'], fromLogin: 0 },
      ];
      const c = await connected(page, { harnesses, loginPath: { ok: true, entries: 1, ms: 56 } });
      await expect(c).toContainText(`2.1.300 at /opt/tools/bin/claude${THROUGH}`);
      await expect.soft(c, 'on the daemon’s own PATH').toContainText('1.0.0 at /usr/bin/kiro-cli');
      await expect.soft(c.getByText(THROUGH), 'no other CLI says it').toHaveCount(1);
      await expect.soft(c.getByText('wasn’t used'), 'a lookup that worked needs no line').toHaveCount(0);
      await audit(page, 'CLIs found through the login shell');
    });

    test('#474 a CLI found past the folders the daemon lists never claims the login shell', async ({ page }) => {
      // The daemon lists the first 32 folders it looked in. With a login PATH that long, the found path isn’t among them.
      const looked = Array.from({ length: 32 }, (_, i) => `/login/${i}/bin/claude`);
      const harnesses = [{ name: 'claude-code', path: '/usr/bin/claude', version: '2.1.300', looked, fromLogin: 32 }];
      const c = await connected(page, { harnesses, loginPath: { ok: true, entries: 40, ms: 56 } });
      await expect(c).toContainText('2.1.300 at /usr/bin/claude');
      await expect.soft(c.getByText(THROUGH)).toHaveCount(0);
    });

    test('#474 a login shell that wasn’t read has a plain line with the daemon’s reason, and no warning', async ({ page }) => {
      const c = await connected(page, { harnesses: [], loginPath: { ok: false, why: '/bin/zsh didn’t print its PATH within 5 s.' } });
      await expect(
        c.getByText(
          'Your login shell’s PATH wasn’t used: /bin/zsh didn’t print its PATH within 5 s. The daemon looked on its own PATH and in the usual install folders instead.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect.soft(c.locator('.ho-problem')).toHaveCount(0);
      await audit(page, 'a login shell that wasn’t read');
    });

    test('#474 a reason that ends in the system’s own words still ends as a sentence', async ({ page }) => {
      const c = await connected(page, { harnesses: [], loginPath: { ok: false, why: '/bin/zsh couldn’t start: spawn /bin/zsh ENOENT' } });
      await expect(c.getByText('spawn /bin/zsh ENOENT. The daemon looked on its own PATH')).toBeVisible();
    });
  });
