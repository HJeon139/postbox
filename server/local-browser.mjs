// A browser on this computer that can take a page’s picture from a command line, for an agent here to look at what it
// changed (designs/architecture/assets.md, “Pictures an agent opened”). Postbox only names it: the agent runs it, with
// its own permissions.

import { accessSync, constants, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** How long what was found is taken as still so. */
const KEEP_MS = 10 * 60 * 1000;

/** Where each system keeps a browser that isn’t on the PATH, or is. */
const INSTALLED = {
  darwin: ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`),
  linux: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].map((n) => `/usr/bin/${n}`),
};

/** Playwright’s headless shells in its cache, the newest build first. @param {string} home @param {string} platform */
function shells(home, platform) {
  const cache = platform === 'darwin' ? join(home, 'Library/Caches/ms-playwright') : join(home, '.cache/ms-playwright');
  const in_ = (/** @type {string} */ dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return []; // none there
    }
  };
  const builds = in_(cache).filter((n) => /^chromium_headless_shell-\d+$/.test(n));
  builds.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  return builds.flatMap((n) =>
    in_(join(cache, n))
      .filter((d) => d.startsWith('chrome-'))
      .map((d) => join(cache, n, d, 'chrome-headless-shell')),
  );
}

/** @param {string} path */
function runs(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false; // not there, or not its to run
  }
}

/** The first browser found, or ''. @param {{ home?: string, platform?: string, can?: (path: string) => boolean }} [o] */
export function findBrowser({ home = homedir(), platform = process.platform, can = runs } = {}) {
  const installed = platform === 'darwin' || platform === 'linux' ? INSTALLED[platform] : [];
  return [...shells(home, platform), ...installed].find(can) ?? '';
}

let found = { at: Number.NEGATIVE_INFINITY, path: '' };

/** findBrowser, kept for a while, as each turn asks. @param {number} [now] */
export function localBrowser(now = Date.now()) {
  if (now - found.at > KEEP_MS) found = { at: now, path: findBrowser() };
  return found.path;
}
