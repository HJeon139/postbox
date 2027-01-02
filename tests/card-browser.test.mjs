// What a card’s hung capture costs the browser it shares with the others (server/view-app/browser.mjs): its own page,
// and the browser only when that won’t close either.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AppBrowser } from '../server/view-app/browser.mjs';
import { tempDir } from './temp-dirs.mjs';

const AT = { origin: 'http://127.0.0.1:1', threadId: 't', itemId: 'i', width: 1000, theme: /** @type {const} */ ('light') };
const never = () => new Promise(() => {});
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

/** An AppBrowser over a stand-in Chromium whose pages never load. @param {{ closes?: boolean }} [o]  closes: whether a page closes when asked */
function stuck({ closes = true } = {}) {
  const launched = /** @type {any[]} */ ([]);
  const chromium = {
    launch: async () => {
      const b = Object.assign(new EventEmitter(), {
        contexts: /** @type {any[]} */ ([]),
        closed: false,
        close: async () => {
          b.closed = true;
          // As Playwright does: the event comes later.
          setTimeout(() => b.emit('disconnected'), 10);
        },
        newContext: async () => {
          let fail = (/** @type {Error} */ _e) => {};
          const gone = new Promise((_, no) => (fail = no));
          gone.catch(() => {});
          const c = {
            closed: false,
            route: async () => {},
            newPage: async () => ({ goto: () => gone }),
            close: () => {
              if (!closes) return never();
              c.closed = true;
              fail(new Error('Target closed'));
              return Promise.resolve();
            },
          };
          b.contexts.push(c);
          return c;
        },
      });
      launched.push(b);
      return b;
    },
  };
  const dir = tempDir('pb-shell-');
  writeFileSync(join(dir, 'browsers.json'), JSON.stringify({ browsers: [{ name: 'chromium-headless-shell', revision: '1' }] }));
  mkdirSync(join(dir, 'chromium_headless_shell-1', 'here'), { recursive: true });
  writeFileSync(join(dir, 'chromium_headless_shell-1', 'here', 'chrome-headless-shell'), '');
  return { launched, browser: new AppBrowser({ dir, pkg: dir, load: async () => ({ chromium }), closeMs: 50 }) };
}

test('a card given up on closes its own page, and leaves the browser and the other pages be', async () => {
  const { browser, launched } = stuck();
  const stop = new AbortController();
  const mine = browser.captureCard({ ...AT, signal: stop.signal });
  void browser.captureCard(AT).catch(() => {});
  await tick();
  stop.abort();
  await assert.rejects(mine);
  await tick();
  assert.deepEqual(
    launched[0].contexts.map((/** @type {any} */ c) => c.closed),
    [true, false],
  );
  assert.equal(launched[0].closed, false);
  await browser.close();
});

test('a page that won’t close takes its browser with it, and the next capture starts a new one', async () => {
  const { browser, launched } = stuck({ closes: false });
  const stop = new AbortController();
  void browser.captureCard({ ...AT, signal: stop.signal }).catch(() => {});
  await tick();
  stop.abort();
  await tick(120);
  assert.equal(launched[0].closed, true);
  void browser.captureCard(AT).catch(() => {});
  await tick();
  assert.equal(launched.length, 2);
  await browser.close();
  assert.equal(launched[1].closed, true);
});

test('a browser started as the last one closes is still Postbox’s to close, and none starts once Postbox stops', async () => {
  const { browser, launched } = stuck();
  await browser.browser();
  void browser.close();
  await browser.browser();
  await tick(40);
  await browser.close({ forGood: true });
  assert.deepEqual(
    launched.map((b) => b.closed),
    [true, true],
  );
  await assert.rejects(browser.captureCard(AT), /stopping/);
  assert.equal(launched.length, 2);
});
