// The pre-display check queue for agent-written apps. Hidden frames report three sizes before an app is shown.

import { api, client } from './client.mjs';
import { theme } from './sandbox-libs.mjs';

const checks = new Map(); // `${appId}:${version}` → { appId, version, results: Map(width → problems), frames, timer, resolve }
const failed = new Set(); // saves to the server that wait for the connection to reopen before retrying
// 375 and 1280 px wide, as tall as a check frame, and 1000 × 680, the size a visual is read at, where the frame checks
// only what shows before any scrolling (#997). A result is keyed by its frame’s width. Each frame loads at that width,
// and keeps it, so what an app does at load is what it does there.
const FRAMES = [{ width: 375 }, { width: 1280 }, { width: 1000, height: 680, view: true }];
const WIDTHS = FRAMES.map((f) => f.width);
const NO_CHECK = new URLSearchParams(location.search).has('nocheck');
/** @type {((id: string, version: number, options: { check: boolean, width: number, height?: number, view?: boolean }) => HTMLElement) | null} */
let makeFrame = null;
/** @type {() => Set<unknown>} */
let pauseFrames = () => new Set();
/** @type {(paused: Set<unknown>) => void} */
let resumeFrames = () => {};
let running = false;
let scheduled = false;
const after = new Set();

/** Records one hidden frame’s result. */
export function recordAppCheck(appId, version, width, problems) {
  const c = checks.get(`${appId}:${version}`);
  if (!c || c.done) return;
  c.results.set(width, problems);
  if (c.results.size === WIDTHS.length) void finishCheck(appId, version);
}

function startAppCheck(appId, version) {
  const key = `${appId}:${version}`;
  if (checks.has(key)) return checks.get(key).promise;
  /** @type {{ appId: string, version: number, results: Map<number, any[]>, frames: HTMLElement[], timer: ReturnType<typeof setTimeout> | null, done: boolean, attempt: number, resolve: () => void, promise: Promise<void> }} */
  const c = { appId, version, results: new Map(), frames: [], timer: null, done: false, attempt: 0, resolve: () => {}, promise: Promise.resolve() };
  c.promise = new Promise((resolve) => {
    c.resolve = resolve;
  });
  checks.set(key, c);
  launchFrames(appId, version, c);
  return c.promise;
}

function launchFrames(appId, version, check) {
  check.results.clear();
  for (const frame of check.frames) frame.remove();
  check.frames = [];
  for (const size of FRAMES) {
    const frame = /** @type {NonNullable<typeof makeFrame>} */ (makeFrame)(appId, version, { check: true, ...size });
    check.frames.push(frame);
    exercise(/** @type {HTMLIFrameElement} */ (frame));
    document.body.append(frame);
  }
  check.timer = setTimeout(() => {
    if (check.attempt++ === 0) return launchFrames(appId, version, check);
    for (const width of WIDTHS)
      if (!check.results.has(width))
        check.results.set(width, [{ code: 'no-answer', message: `The app didn’t finish loading within 10 seconds at ${width} px.` }]);
    void finishCheck(appId, version);
  }, 10_000);
}

/**
 * A live frame is resized and can hear a theme change in its first second, often before an app’s own setup, such as
 * `await postbox.load('d3')`, has finished, so a handler that draws then throws (#819). Once the app has loaded, each
 * check frame is told to fire a resize event (app/kit/kit.js), and hears the other theme and then its own again, all
 * before the check measures (app/kit/check.js waits 600 ms after the app is ready, then for the layout to hold still).
 * An error in those handlers is a script-error, as any other is. The frame keeps its width, so what the check measures
 * and names is that width, and what an app sized at load still fits.
 * @param {HTMLIFrameElement} frame
 */
function exercise(frame) {
  const send = (m) => frame.contentWindow?.postMessage({ __pb: 1, ...m }, '*');
  frame.addEventListener(
    'load',
    () => {
      setTimeout(() => {
        send({ type: 'resize' });
        send({ type: 'theme', theme: theme() === 'dark' ? 'light' : 'dark' });
      }, 100);
      setTimeout(() => send({ type: 'theme', theme: theme() }), 250);
    },
    { once: true },
  );
}

async function finishCheck(appId, version) {
  const key = `${appId}:${version}`;
  const c = checks.get(key);
  if (!c || c.done) return;
  c.done = true;
  clearTimeout(c.timer);
  for (const frame of c.frames) frame.remove();
  const seen = new Set();
  const problems = [...c.results.values()].flat().filter((problem) => {
    const key = problem.code + problem.message;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  try {
    await api(`/api/apps/${encodeURIComponent(appId)}/check`, { version, problems });
  } catch {
    try {
      await api(`/api/apps/${encodeURIComponent(appId)}/check`, { version, problems });
    } catch {
      checks.delete(key);
      failed.add(key);
    }
  } finally {
    c.resolve();
  }
}

/**
 * Drops each running check whose version is no longer what the app shows: a newer version came, or the app was retired.
 * The server ignores a result for either (server/apps.mjs, appCheck), so it posts nothing, and drain() moves on to the
 * current version at once instead of waiting the old check out. Its key is forgotten, not marked failed.
 */
function dropOvertaken() {
  for (const [key, c] of checks) {
    if (c.done) continue;
    const app = client.state?.apps?.[c.appId];
    if (app && !app.retired && app.current === c.version) continue;
    c.done = true;
    clearTimeout(c.timer);
    for (const frame of c.frames) frame.remove();
    checks.delete(key);
    c.resolve();
  }
}

function pending() {
  return Object.values(client.state?.apps ?? {}).filter(
    (app) => !app.retired && app.check.status === 'pending' && !checks.has(`${app.id}:${app.current}`) && !failed.has(`${app.id}:${app.current}`),
  );
}

async function drain() {
  if (running || NO_CHECK || !makeFrame || document.visibilityState !== 'visible' || !pending().length) return;
  running = true;
  const paused = pauseFrames();
  try {
    while (pending().length) {
      const app = pending()[0];
      await startAppCheck(app.id, app.current);
    }
  } finally {
    running = false;
    resumeFrames(paused);
    for (const fn of after) fn();
    after.clear();
  }
}

function schedule() {
  if (scheduled || running || NO_CHECK) return;
  scheduled = true;
  queueMicrotask(async () => {
    try {
      if (!pending().length || document.visibilityState !== 'visible') return;
      if (navigator.locks) await navigator.locks.request('postbox-app-check', () => drain());
      else await drain();
    } finally {
      scheduled = false;
      if (pending().length && document.visibilityState === 'visible') schedule();
    }
  });
}

/** Starts checks for every pending app, including apps in conversations or topic threads this page hasn’t opened. */
/** @param {NonNullable<typeof makeFrame>} frame @param {{ pause?: typeof pauseFrames, resume?: typeof resumeFrames }} [options] */
export function installAppChecks(frame, { pause, resume } = {}) {
  makeFrame = frame;
  if (pause) pauseFrames = pause;
  if (resume) resumeFrames = resume;
  client.on((change) => {
    if (change.type === 'connection' && client.connection === 'open') failed.clear();
    if (change.type === 'load' || change.type === 'app') dropOvertaken();
    if (change.type === 'load' || change.type === 'app' || (change.type === 'connection' && client.connection === 'open')) schedule();
  });
  addEventListener('visibilitychange', schedule);
  schedule();
}

export const appChecksRunning = () => running;
export function afterAppChecks(fn) {
  after.add(fn);
}
