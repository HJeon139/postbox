// This script is inlined before kit.js in a block scope so names can’t clash with app code. It reports the app’s height
// to Postbox through the kit (app/js/apps.mjs, app/js/app-height.mjs), and lets app/kit/graph.js wait until the page is
// laid out. Off-screen frames have no layout boxes initially and fire neither ResizeObserver nor rAF, so this polls
// with backoff until boxes appear.
{
  const SOON_MS = 20;
  const LATEST_MS = 1000;
  /** Whether the app’s page is laid out, so a size measured in it is real. */
  const laidOut = () => innerWidth > 0 && document.documentElement.getClientRects().length > 0;
  /** Whether the app hides its own page, as one may until it has drawn: no layout is coming until it shows itself. */
  const hidden = () => getComputedStyle(document.documentElement).display === 'none';
  /** @type {Promise<void> | null} */
  let waiting = null;
  /**
   * Nothing to wait for in a page that’s laid out, or that the app itself hides. Otherwise a promise for when it is, one
   * for all who ask meanwhile, so they go on in the order they asked, and a graph drawn again isn’t replaced by its first
   * drawing.
   */
  window.__pbLaidOut = () => {
    if (waiting !== null || laidOut() || hidden()) return waiting ?? undefined;
    waiting = new Promise((done) => {
      let wait = SOON_MS;
      const look = () => {
        if (!laidOut() && !hidden()) {
          setTimeout(look, wait);
          wait = Math.min(wait * 2, LATEST_MS);
          return;
        }
        waiting = null;
        done();
      };
      look();
    });
    return waiting;
  };

  window.__pbSize = (/** @type {(msg: { type: 'size', height: number, window: number }) => void} */ post) => {
    let last = 0;
    // Without the looks again an app kept its placeholder’s height after a reload until the person scrolled near it, and
    // grew as they read.
    let wait = SOON_MS;
    let timer = 0;
    const lookAgain = () => {
      clearTimeout(timer);
      timer = setTimeout(now, wait);
      wait = Math.min(wait * 2, LATEST_MS);
    };
    /** Reports the app’s height when it isn’t the one reported last, once the app is laid out. */
    const now = () => {
      if (!laidOut()) return lookAgain();
      wait = SOON_MS;
      const height = Math.ceil(document.documentElement.scrollHeight);
      if (height === last) return;
      last = height;
      post({ type: 'size', height, window: innerHeight });
    };
    // Not on resize: each height reported resizes the frame, so an app as tall as 110% of its window would grow for good.
    addEventListener('load', now);
    if (window.ResizeObserver) new ResizeObserver(now).observe(document.documentElement);
    /** Reports the height again, whatever was reported last. */
    const again = () => {
      last = 0;
      now();
    };
    return { now, again };
  };
}
