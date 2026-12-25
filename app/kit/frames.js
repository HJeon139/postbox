// This script is inlined after kit.js and before the app’s own code (#438). It wraps requestAnimationFrame and reports
// a run of frames that lasts IDLE_MS with no input from the person, where each frame starts within GAP_MS of the last
// one. A check’s hidden frame never reports. The person sees nothing, since only the agent can fix its app.
{
  const init = JSON.parse(document.querySelector('script[data-init]')?.dataset.init || '{}');
  // A browser spec sets a shorter time before the page loads (tests/browser/app-animating.spec.mjs); the app’s own code
  // runs after this script, so it can’t.
  const IDLE_MS = Number(window.__pbIdleMs) > 0 ? Number(window.__pbIdleMs) : 30_000;
  // A rest this long between one frame’s work and the next frame ends a run: a tab in the background or an app off
  // screen draws none, and a loop that rests this long isn’t drawing every frame.
  const GAP_MS = 200;
  const raf = window.requestAnimationFrame.bind(window);
  let lastInput = performance.now();
  let runFrom = 0;
  let lastFrame = 0;
  let reported = !!init.check;
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart'])
    addEventListener(
      type,
      () => {
        lastInput = performance.now();
      },
      { capture: true, passive: true },
    );

  /** One frame of the app’s, at time `now`: a run that lasts IDLE_MS with no input since its start is reported. */
  const drew = (now) => {
    if (now - lastFrame > GAP_MS) runFrom = now;
    lastFrame = now;
    if (reported || now - Math.max(runFrom, lastInput) < IDLE_MS) return;
    reported = true;
    parent.postMessage({ __pb: 1, appId: init.appId, version: init.version, type: 'animating' }, '*');
  };
  window.requestAnimationFrame = (cb) => {
    if (typeof cb !== 'function') return raf(cb);
    return raf((now) => {
      drew(now);
      try {
        cb(now);
      } finally {
        // The next frame’s gap counts from where this one’s work ended, so a loop whose every frame is slow runs on.
        lastFrame = performance.now();
      }
    });
  };
}
