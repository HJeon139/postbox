// What the slow-picture specs share (designs/review-media-cases.md, “SVG and AVIF”, 3.28–3.31): the pictures, a room
// that shows one in a review, and pages made slow or busy.
//
// How long a file takes to draw depends on the machine: Chromium with a GPU draws in 0.1 s what takes it seconds
// without one. So a slow picture here is one whose frame the page holds as it’s shown, as a picture drawn on the page’s
// own thread holds it (WebKit), for every file named slow-*.

import { expect } from '@playwright/test';

/** @typedef {typeof import('./review-media.mjs').mediaRoom} mediaRoom */

export const NS = 'xmlns="http://www.w3.org/2000/svg"';
export const PICTURE = `<svg ${NS} width="800" height="600"><rect width="800" height="600" fill="rgb(0,0,255)"/></svg>`;
export const SAID = '“The plan” takes too long to draw.';
/** One pixel. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/**
 * Holds the frame that first shows each slow picture on the screen for ms, where it’s painted, and asks for /holding
 * as it starts, since a held page can’t be asked. A picture named away-* is held once, the page hidden meanwhile, as
 * when the person switches tabs: time away, not drawing. away: the first slow picture’s hold is time away too.
 * @param {import('@playwright/test').Page} page @param {number} ms
 */
export async function slowPictures(page, ms, away = false) {
  await page.route('**/holding', (r) => r.fulfill({ status: 204 }));
  await page.addInitScript(
    ([ms, away]) => {
      const held = new WeakSet();
      let wentAway = !away;
      let awayOnce = false;
      const look = () => {
        const shown = /** @type {NodeListOf<HTMLImageElement>} */ (
          document.querySelectorAll('img[src*="slow-"]:not([data-held]), img[src*="away-"]:not([data-held])')
        );
        for (const img of shown) {
          const { top, bottom } = img.getBoundingClientRect();
          if (held.has(img) || !img.complete || !img.naturalWidth || bottom < 0 || top > innerHeight) continue;
          held.add(img);
          const isAway = img.src.includes('away-');
          if (isAway && awayOnce) continue;
          awayOnce ||= isAway;
          const hidden = isAway || !wentAway;
          wentAway = true;
          // After this frame’s layout, before its paint, as drawing it is.
          const drawing = new ResizeObserver(() => {
            drawing.disconnect();
            // Sent before the page holds: a held page sends nothing.
            const said = new XMLHttpRequest();
            said.open('GET', '/holding', false);
            said.send();
            if (hidden) switched('hidden');
            const end = performance.now() + ms;
            while (performance.now() < end);
            if (hidden) switched('visible');
          });
          drawing.observe(img);
        }
        requestAnimationFrame(look);
      };
      const switched = (/** @type {string} */ state) => {
        Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
        Object.defineProperty(document, 'hidden', { value: state === 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      };
      requestAnimationFrame(look);
    },
    [ms, away],
  );
}

/**
 * Holds the page for ms as soon as a picture that isn’t slow is shown and loaded, before the frame that draws it: work
 * of the page’s own. @param {import('@playwright/test').Page} page @param {number} ms
 */
export async function busyPage(page, ms) {
  await page.addInitScript((ms) => {
    const busy = () => {
      const end = performance.now() + ms;
      while (performance.now() < end);
    };
    new MutationObserver((records) => {
      for (const r of records) {
        const img = /** @type {HTMLImageElement} */ (r.target);
        if (!img.matches('img.md-img:not([data-held]):not([src*="slow-"])') || r.oldValue === null) continue;
        if (img.complete) busy();
        else img.addEventListener('load', busy, { once: true });
      }
    }).observe(document, { subtree: true, attributeFilter: ['data-held'], attributeOldValue: true });
  }, ms);
}

/**
 * Waits until the page has drawn two frames: a slow picture drawn again with its block holds the frame that shows it,
 * and asks for /holding as it does. A navigation started during that request waits on it, and it on the navigation
 * (#2509). @param {import('@playwright/test').Page} page
 */
export const framesDrawn = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/**
 * Opens a conversation whose slow picture will hold the page, and waits until it does. It doesn’t wait for the page to
 * hear the server, as a room’s open() does: a page whose frame is held can’t answer, and in the plain pass its picture
 * can be shown before it’s asked (#2503). @param {import('@playwright/test').Page} page @param {string} origin @param {string} threadId
 */
export async function openHeld(page, origin, threadId) {
  const holding = page.waitForRequest('**/holding');
  await page.goto('about:blank');
  await page.goto(`${origin}/#/t/${threadId}`, { waitUntil: 'commit' });
  await holding;
}

/** A picture small enough that several fit in view, side by side. */
export const SMALL = `<svg ${NS} width="200" height="150"><rect width="200" height="150" fill="rgb(0,0,255)"/></svg>`;
/** Lines that keep what’s between them out of view, wherever the conversation opens: at its start or its end. */
export const FAR = 'A line.\n\n'.repeat(60);

/**
 * Brings pictures into view together once each has loaded out of sight, so the page shows them in one frame, however
 * the page and their files were timed: the plain pass draws a review at once, and its pictures can load a frame apart
 * (#2509). They sit between FAR lines; each is loaded where it is, then the first is scrolled to.
 * @param {import('@playwright/test').Locator} block @param {string[]} names
 */
export async function inViewTogether(block, names) {
  const pictures = names.map((name) => block.getByRole('img', { name, includeHidden: true }));
  for (const img of pictures) {
    await expect(img, 'out of sight until it’s in view').toHaveAttribute('data-held', '');
    await img.evaluate((/** @type {HTMLImageElement} */ i) => {
      i.loading = 'eager';
    });
    await expect.poll(() => img.evaluate((/** @type {HTMLImageElement} */ i) => i.complete && i.naturalWidth > 0)).toBe(true);
  }
  await pictures[0].evaluate((i) => i.scrollIntoView({ block: 'center' }));
}

/**
 * A room whose review shows this file, and the draft’s words after it.
 * @param {Awaited<ReturnType<typeof mediaRoom>>} m @param {string} title @param {string} name
 */
export async function room(m, title, name, draft = `![The plan](${name})\n\nAfter it.`) {
  const r = m.room(title);
  await m.put(name, PICTURE);
  await r.send('show_block', draft, [name]);
  return r;
}
/** The picture once it’s on the screen and Postbox has timed it. @param {import('@playwright/test').Locator} block */
export async function drawn(block) {
  const img = block.getByRole('img', { name: 'The plan' });
  await expect(img).toBeVisible({ timeout: 10_000 });
  await expect(img).toHaveAttribute('data-drawn', '', { timeout: 10_000 });
  return img;
}
/** The place of a picture that takes too long to draw. @param {import('@playwright/test').Locator} block */
export const said = (block) => block.locator('.img-failed', { hasText: SAID });

/**
 * Keeps each picture from the screen once it’s shown, so it’s never timed: as one still drawing. The page’s shownAt
 * says when. first: only the first one shown. @param {import('@playwright/test').Page} page
 */
export async function keptFromScreen(page, first = false) {
  await page.addInitScript((first) => {
    let kept = 0;
    new MutationObserver((records) => {
      for (const { target } of records) {
        const img = /** @type {HTMLImageElement} */ (target);
        if (img.dataset.held !== undefined || (first && kept)) continue;
        kept++;
        img.style.display = 'none';
        /** @type {any} */ (window).shownAt = performance.now();
      }
    }).observe(document, { subtree: true, attributeFilter: ['data-held'] });
  }, first);
}

/** Gives pictures named viewbox-* no natural size, as a browser may for an SVG with only a viewBox. @param {import('@playwright/test').Page} page */
export async function noNaturalSize(page) {
  await page.addInitScript(() => {
    for (const side of ['naturalWidth', 'naturalHeight']) {
      const own = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, side));
      Object.defineProperty(HTMLImageElement.prototype, side, {
        get() {
          return this.src.includes('viewbox-') ? 0 : own.get?.call(this);
        },
      });
    }
  });
}

/** An SVG with only a viewBox. */
export const VIEWBOX = `<svg ${NS} viewBox="0 0 40 20"><rect width="40" height="20" fill="rgb(0,0,255)"/></svg>`;

/** Once the page has shown a picture it keeps from the screen, and ms later. @param {import('@playwright/test').Page} page */
export async function shown(page, ms = 0) {
  await expect.poll(() => page.evaluate(() => performance.now() - /** @type {any} */ (window.shownAt ?? Infinity))).toBeGreaterThan(ms);
}
