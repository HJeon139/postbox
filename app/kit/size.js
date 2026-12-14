// Inlined before the kit in every app page: how tall the app is, which the kit reports to Postbox, and Postbox sizes the
// app’s frame to it, up to its cap (app/js/apps.mjs). Moved out of kit.js.
window.__pbSize = (/** @type {(msg: { type: 'size', height: number }) => void} */ post) => {
  let last = 0;
  /** Reports the app’s height when it isn’t the one reported last. */
  const now = () => {
    const height = Math.ceil(document.documentElement.scrollHeight);
    if (height === last) return;
    last = height;
    post({ type: 'size', height });
  };
  addEventListener('load', now);
  if (window.ResizeObserver) new ResizeObserver(now).observe(document.documentElement);
  /** Reports the height again, whatever was reported last. */
  const again = () => {
    last = 0;
    now();
  };
  return { now, again };
};
