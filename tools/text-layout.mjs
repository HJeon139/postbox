// The layout check of Postbox’s own screens (#681): text drawn over text or run into a control, text cut off by its
// box, and words broken mid-word. It runs the pre-display check’s own text checks (app/kit/check-layout.js,
// check-text.js), and app/kit/check-breaks.js beside them, so agents’ apps and Postbox’s screens are held to one rule.
// The browser specs run it through tests/browser/text-layout.mjs, and the UAT runner on each whole-window screenshot
// (tools/uat/layout-probe.mjs). Each finding names the element by a short selector path and quotes at most 40
// characters of its text.

import { readFileSync } from 'node:fs';

const kit = (name) => readFileSync(new URL(`../app/kit/${name}`, import.meta.url), 'utf8');
// Each file runs in a function of its own, as it would as a script of its own: check-text.js’s 'use strict' stays its
// own, and no file’s names reach another’s.
const own = (name) => `(function () {\n${kit(name)}\n})();`;

/**
 * An expression for page.evaluate that resolves to the page’s problems at the window’s width, as { code, message }:
 * text-overlap, text-overflow, text-cut-off, text-on-control and mid-word-break. It measures overlaps twice, a second
 * apart, as the pre-display check does, so the page should hold still. check-layout.js, written for hidden frames, runs
 * animation frames on a timer, so the page’s own are put back once it loads, and the window’s scroll after. Only the
 * heights the browser remembers for the items it drew stay changed.
 * Its __pbCheck stands in for kit.js’s rgb and lum, which check-text.js reads as it loads and nothing it calls uses.
 */
export const TEXT_LAYOUT = `(async () => {
  const kept = { raf: window.requestAnimationFrame, caf: window.cancelAnimationFrame, x: scrollX, y: scrollY, end: false };
  window.__pbCheck = { rgb: () => null, lum: () => 0 };
  const page = document.scrollingElement;
  const drawn = document.createElement('style');
  try {
    // The transcript lets the browser skip the items off screen (#712), and asking what’s drawn at a point finds
    // nothing of one until a frame draws it, so everything is drawn while the check measures. Drawn, the items above
    // take their real heights, and the page’s view holds its place (view-state.mjs) over two frames; the scroll it’s
    // put back to is where it is after that, or the end, if it was at the end (within 2 px, view-geometry.mjs).
    drawn.textContent = '* { content-visibility: visible !important; }';
    document.head.append(drawn);
    await new Promise((ok) => kept.raf.call(window, () => kept.raf.call(window, ok)));
    Object.assign(kept, { x: scrollX, y: scrollY, end: page.scrollHeight - page.scrollTop - page.clientHeight <= 2 });
    ${own('check-layout.js')}
    // The page isn’t a hidden frame: its own animation frames run, and its own ids cancel them.
    window.requestAnimationFrame = kept.raf;
    window.cancelAnimationFrame = kept.caf;
    ${own('check-text.js')}
    ${own('check-breaks.js')}
    const c = window.__pbCheck;
    const w = innerWidth;
    const found = await Promise.all([c.textOverlap(w), c.textOverflow(w), c.cutOff(w), c.textOnControl(w), c.midWordBreaks(w)]);
    return found.flat();
  } finally {
    drawn.remove();
    delete window.__pbCheck;
    window.requestAnimationFrame = kept.raf;
    window.cancelAnimationFrame = kept.caf;
    scrollTo({ left: kept.x, top: kept.end ? page.scrollHeight : kept.y, behavior: 'instant' });
  }
})()`;
