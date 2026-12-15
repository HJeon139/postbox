// The page’s lag log (#821): each key or click that took 500 ms or more to answer, as the browser’s Event Timing
// measured it, from its input to the next frame drawn. Off the input path: entries arrive in the observer’s callback,
// after the frame they describe, and Postbox’s own handlers change in nothing. A browser without Event Timing gets a
// coarser fallback, for keys only: a timer from the keydown to the second frame after it. A record holds only Postbox’s
// values, never the room’s text. It stays in this page, bounded; sending it to the server is #821’s next slice.

/** A key or click this slow, or slower, is a lag event (#821). */
const SLOW_MS = 500;
/** The records kept, newest last. */
const KEEP = 50;
/** The interactions Event Timing reports for a key or a click. */
const TYPES = new Set(['keydown', 'keypress', 'pointerdown', 'pointerup', 'click']);

/**
 * The fallback’s records say so, and have no split of their duration.
 * @typedef {{ kind: 'interaction', type: string, at: number, duration: number, role: string }
 *   & ({ inputDelay: number, processing: number, presentation: number } | { fallback: true })} LagRecord
 */
/** @type {LagRecord[]} */
export const lagLog = [];
let started = false;
/** Whether the log is observing. */
export const lagLogStarted = () => started;

/** Where an interaction happened, by role, never by its text. @param {any} target */
function roleOf(target) {
  const el = target instanceof Element ? target : null;
  if (!el) return 'other';
  if (el.closest('#composer-input, #side-input')) return 'composer';
  if (el.closest('iframe')) return 'app';
  if (el.closest('[data-block-item]')) return 'block';
  if (el.closest('.rail')) return 'rail';
  return 'other';
}

/** @param {LagRecord} r */
function keep(r) {
  lagLog.push(r);
  if (lagLog.length > KEEP) lagLog.shift();
}

/** One interaction counts once, by its id, kept bounded. */
const counted = new Set();

/** @param {any} e a PerformanceEventTiming */
function record(e) {
  if (e.duration < SLOW_MS || !TYPES.has(e.name) || document.visibilityState === 'hidden') return;
  const key = e.interactionId || `${e.name}@${e.startTime}`;
  if (counted.has(key)) return;
  if (counted.size >= KEEP * 4) counted.clear();
  counted.add(key);
  const inputDelay = Math.max(0, e.processingStart - e.startTime);
  const processing = Math.max(0, e.processingEnd - e.processingStart);
  keep({
    kind: 'interaction',
    type: e.name,
    at: Math.round(performance.timeOrigin + e.startTime),
    duration: Math.round(e.duration),
    inputDelay: Math.round(inputDelay),
    processing: Math.round(processing),
    presentation: Math.max(0, Math.round(e.duration - inputDelay - processing)),
    role: roleOf(e.target),
  });
}

/** @param {unknown} err */
function stopped(err) {
  started = false;
  console.warn(`Postbox’s lag log stopped: ${/** @type {Error} */ (err).message}`);
}

/**
 * Times keys where the browser has no Event Timing: from the keydown to the second frame after it, the first one that
 * can show what its handlers did. A page that hides stops drawing frames, so a key whose page changed visibility before
 * those frames, or is hidden when they run, isn’t recorded.
 */
function startFallback() {
  const listening = new AbortController();
  let visibilityChanges = 0;
  /** @param {() => void} step */
  const guarded = (step) => {
    try {
      step();
    } catch (err) {
      listening.abort();
      stopped(err);
    }
  };
  const { signal } = listening;
  document.addEventListener(
    'visibilitychange',
    () => {
      visibilityChanges++;
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'keydown',
    (e) =>
      guarded(() => {
        const before = visibilityChanges;
        const role = roleOf(e.target);
        requestAnimationFrame(() =>
          requestAnimationFrame(() =>
            guarded(() => {
              const duration = performance.now() - e.timeStamp;
              if (signal.aborted || visibilityChanges !== before || duration < SLOW_MS || document.visibilityState === 'hidden') return;
              keep({
                kind: 'interaction',
                type: 'keydown',
                at: Math.round(performance.timeOrigin + e.timeStamp),
                duration: Math.round(duration),
                role,
                fallback: true,
              });
            }),
          ),
        );
      }),
    { capture: true, signal },
  );
}

/**
 * Starts the log, once: Event Timing’s observer, or the fallback where the browser has none. An error in either turns
 * the log off for the session, and never reaches the page. Returns whether it started.
 */
export function startLagLog() {
  if (started) return true;
  if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes('event')) {
    startFallback();
    started = true;
    return true;
  }
  /** @type {PerformanceObserver | null} */
  let observer = null;
  try {
    observer = new PerformanceObserver((list) => {
      try {
        for (const e of list.getEntries()) record(e);
      } catch (err) {
        observer?.disconnect();
        stopped(err);
      }
    });
    // The lowest threshold the browser takes, as PF-1’s bench uses (#777); the log keeps only 500 ms or more.
    observer.observe(/** @type {any} */ ({ type: 'event', durationThreshold: 16 }));
  } catch {
    return false;
  }
  started = true;
  return true;
}
