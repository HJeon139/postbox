// This module records both sides of one click on a part of a review’s app (#1726), which in CI sometimes opens no
// comment box. In the frame, it keeps each click (in the capture phase, before the kit’s listener) and each `pin` or
// `anchors` the kit posts; on the page, each such message it hears. It attaches `pin-record.json` only to a test that
// failed.

import { writeFile } from 'node:fs/promises';
import { test } from '@playwright/test';

/** What each page’s armed recorder reads back. @type {WeakMap<import('@playwright/test').Page, () => Promise<any>>} */
const armed = new WeakMap();

/**
 * Starts recording the click path of the review’s app frame in `block`. Call it once the frame is drawn, before the
 * pointer moves onto the part.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block
 */
export async function recordPin(page, block) {
  await page.evaluate(() => {
    const log = [];
    /** @type {any} */ (window).__pinPage = log;
    addEventListener(
      'message',
      (e) => {
        const m = e.data;
        if (m?.__pb && (m.type === 'pin' || m.type === 'anchors'))
          log.push({ at: Math.round(performance.now()), type: m.type, anchor: m.anchor ?? null, names: m.names ?? null, appId: m.appId });
      },
      true,
    );
  });
  const handle = await block.locator('iframe.app-iframe').elementHandle();
  const frame = await handle?.contentFrame();
  await frame?.evaluate(() => {
    const log = [];
    const w = /** @type {any} */ (window);
    w.__pinFrame = log;
    const tags = () => document.querySelectorAll('.pb-anchor-tag').length;
    addEventListener(
      'click',
      (e) => {
        const t = /** @type {Element} */ (e.target);
        log.push({ at: Math.round(performance.now()), kind: 'click', target: t?.id || t?.tagName || null, x: e.clientX, y: e.clientY, tags: tags() });
      },
      true,
    );
    // The kit posts through the global `parent`, which a page may replace: wrap it to see each post as it goes.
    const real = window.parent;
    w.parent = {
      postMessage(m, o) {
        if (m?.type === 'pin' || m?.type === 'anchors')
          log.push({ at: Math.round(performance.now()), kind: 'post', type: m.type, anchor: m.anchor ?? null, tags: tags() });
        real.postMessage(m, o);
      },
    };
  });
  armed.set(page, async () => ({
    frameUrl: frame?.url() ?? null,
    frameDetached: frame ? frame.isDetached() : null,
    frame:
      frame && !frame.isDetached() ? await frame.evaluate(() => /** @type {any} */ (window).__pinFrame ?? null).catch((e) => `unreadable: ${e.message}`) : null,
    page: await page.evaluate(() => /** @type {any} */ (window).__pinPage ?? null).catch((e) => `unreadable: ${e.message}`),
    frames: page
      .frames()
      .map((f) => f.url())
      .filter((u) => u.includes('/sandbox/app/')),
  }));
}

/** Attaches what the armed recorder saw, only to a test that failed. Register once per spec file. */
export function attachPinRecordOnFailure() {
  test.afterEach(async ({ page }, info) => {
    const read = armed.get(page);
    armed.delete(page);
    if (!read || info.status === info.expectedStatus) return;
    const record = await read().catch((e) => ({ error: e.message }));
    // In the test's own output folder, beside its trace, which CI keeps with the run's traces artifact.
    const path = info.outputPath('pin-record.json');
    await writeFile(path, JSON.stringify(record, null, 2));
    await info.attach('pin-record.json', { path, contentType: 'application/json' });
  });
}
