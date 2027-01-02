// The browser view_app and card pictures draw with, for a spec: the headless shell the specs already installed stands in
// for Postbox’s own download, and the person agreed.

import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { AppBrowser } from '../../server/view-app/browser.mjs';
import { viewOf } from '../../server/view-app/view-of.mjs';
import * as arrange from '../arrange.mjs';
import { playwrightBrowsers } from '../fixtures/playwright-browsers.mjs';

/**
 * A playwright-core of Postbox’s own, as it has outside the specs. The runner records every page opened with the one it
 * shares, and closing a page it records can take over 5 seconds, or fail the next test.
 */
export async function ownPlaywright() {
  const require = createRequire(import.meta.url);
  const shared = Object.keys(require.cache).filter((file) => file.includes('/playwright-core/'));
  const kept = shared.map((file) => /** @type {const} */ ([file, require.cache[file]]));
  for (const file of shared) delete require.cache[file];
  const own = require('playwright-core');
  for (const [file, module] of kept) require.cache[file] = module;
  return own;
}

/** Gives this Postbox the browser and the person’s yes; false when the shell isn’t installed. @param {any} rt */
export async function allowBrowser(rt) {
  const dir = arrange.viewDir(rt);
  viewOf(rt).browser.load = ownPlaywright;
  const shell = new AppBrowser({ dir: playwrightBrowsers() });
  if (shell.status() !== 'ready') return false;
  await mkdir(dir, { recursive: true });
  const { browsers } = JSON.parse(await readFile(join(shell.pkg ?? '', 'browsers.json'), 'utf8'));
  const rev = browsers.find((/** @type {any} */ b) => b.name === 'chromium-headless-shell').revision;
  await symlink(join(playwrightBrowsers(), `chromium_headless_shell-${rev}`), join(dir, `chromium_headless_shell-${rev}`));
  await writeFile(join(dir, 'consent.json'), JSON.stringify({ answer: 'allowed', at: Date.now() }));
  return true;
}
