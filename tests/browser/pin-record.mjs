// #1726: in CI a click on a part of an app in a review sometimes opens no comment box, and the trace can’t say why. Its
// frame was in review mode (it had drawn its name tags), and it hadn’t reloaded, but the trace records neither the
// frame’s own events nor the messages the page heard. This records both sides of one click, from the moment it’s
// armed, and writes them beside the test’s trace only when the test fails, so passing runs stay quiet and the next failure in CI
// says which side dropped the click:
// - in the review’s frame: each click its document saw (capture phase, so before the kit’s own listener), and each
//   `pin` or `anchors` the kit posted to the page, with how many name tags the frame had at that moment;
// - on the page: each `pin` or `anchors` message it heard from an app frame.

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
