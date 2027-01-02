// The browser an agent is told of, to look at a page it changed (server/local-browser.mjs).

import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { lookLine } from '../server/adapters/guide-look.mjs';
import { findBrowser } from '../server/local-browser.mjs';
import { tempDir } from './temp-dirs.mjs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

test('Playwright’s newest headless shell comes before an installed Chrome, which comes before nothing', () => {
  const home = tempDir('pb-browser-');
  const cache = join(home, 'Library/Caches/ms-playwright');
  for (const build of ['999', '1248']) mkdirSync(join(cache, `chromium_headless_shell-${build}`, 'chrome-mac'), { recursive: true });
  const shell = join(cache, 'chromium_headless_shell-1248', 'chrome-mac', 'chrome-headless-shell');
  assert.equal(findBrowser({ home, platform: 'darwin', can: () => true }), shell);
  assert.equal(findBrowser({ home, platform: 'darwin', can: (p) => p === CHROME }), CHROME);
  assert.equal(findBrowser({ home, platform: 'darwin', can: () => false }), '');
  assert.equal(findBrowser({ home, platform: 'win32', can: () => true }), '');
});

test('the line names the browser, and there is none without one', () => {
  assert.match(lookLine(CHROME), /"\/Applications\/Google Chrome\.app\/Contents\/MacOS\/Google Chrome" --headless/);
  assert.match(lookLine(CHROME), /stop it by its process ID, never by name/);
  assert.equal(lookLine(''), '');
});
