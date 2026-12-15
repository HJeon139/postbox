// Inlined before the kit in every app page: how tall the app is, which the kit reports to Postbox, and Postbox sizes the
// app’s frame to it, up to its cap (app/js/apps.mjs), or past it (app/js/app-height.mjs, which reads how tall the window
// was). Moved out of kit.js.
window.__pbSize = (/** @type {(msg: { type: 'size', height: number, window: number }) => void} */ post) => {
  let last = 0;
  // A frame off screen can load before the page has laid it out. Its document has no boxes for a moment then, though it
  // may have a window already, and nothing says when they come: the browser runs no ResizeObserver there. So the kit
  // looks again, less and less often, until they’re there. Without this an app kept its placeholder’s height after a
  // reload until the person scrolled near it, and grew as they read.
  const SOON_MS = 20;
  const LATEST_MS = 1000;
  let wait = SOON_MS;
  let timer = 0;
  const laidOut = () => innerWidth > 0 && document.documentElement.getClientRects().length > 0;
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
