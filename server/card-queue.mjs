// The captures of cards, a few at a time, and none for a while after one hangs (designs/architecture/card-pictures.md):
// a busy room shows many cards at once, and each page the browser draws takes its own memory and processor.

/** How long a capture may take, and how long an answer or a reviewer’s turn waits for one: most take under a second. */
export const WAIT_MS = 8000;
/** How many are drawn at once. */
const AT_ONCE = 3;
/** How long cards go without a picture after a capture hangs. */
const PAUSE_MS = 2 * 60_000;

const PAUSED = 'an earlier one took too long, so Postbox leaves them out for a couple of minutes.';
export const LATE = `it took over ${WAIT_MS / 1000} seconds.`;

/** One capture: begun once it’s being drawn, not while it waits its turn. @template T @typedef {{ draw: (signal: AbortSignal) => Promise<T>, asked: boolean, begun: boolean, at: number, parts: Promise<T>, ok: (p: T) => void, no: (e: Error) => void }} Job */
/** @typedef {{ running: number, waiting: Job<any>[], pausedTo: number }} Queue */
/** Each Postbox’s captures: how many run, those that wait, and when a pause ends. @type {WeakMap<object, Queue>} */
const queues = new WeakMap();
/** @param {object} rt */
function queueOf(rt) {
  let q = queues.get(rt);
  if (!q) queues.set(rt, (q = { running: 0, waiting: [], pausedTo: 0 }));
  return q;
}

/** Whether cards go without pictures now, as a capture hung lately. @param {object} rt */
export const paused = (rt) => queueOf(rt).pausedTo > Date.now();

/**
 * Draws in its turn. One an agent asked for (view_app) goes first, and during a pause too, so it can end it.
 * @template T @param {object} rt @param {(signal: AbortSignal) => Promise<T>} draw  signal: that it’s given up on @param {{ asked?: boolean }} [o] @returns {Job<T>}
 */
export function drawInTurn(rt, draw, { asked = false } = {}) {
  const q = queueOf(rt);
  const job = /** @type {Job<T>} */ ({ draw, asked, begun: false, at: Date.now() });
  job.parts = new Promise((ok, no) => Object.assign(job, { ok, no }));
  if (!asked && paused(rt)) job.no(new Error(PAUSED));
  else {
    q.waiting.push(job);
    if (asked) hurry(rt, job);
    next(q);
  }
  return job;
}

/** Puts one still waiting first, as an agent asked for it now. @param {object} rt @param {Job<any>} job */
export function hurry(rt, job) {
  const q = queueOf(rt);
  if (!q.waiting.includes(job)) return;
  job.asked = true;
  q.waiting = [job, ...q.waiting.filter((j) => j !== job)];
}

/** Starts those there’s room for. @param {Queue} q */
function next(q) {
  while (q.running < AT_ONCE && q.waiting.length) {
    const job = /** @type {Job<any>} */ (q.waiting.shift());
    // The answer or turn that waited for it has gone on by now.
    if (!job.asked && Date.now() - job.at > WAIT_MS) job.no(new Error(LATE));
    else run(q, job);
  }
}

/** @param {Queue} q @param {Job<any>} job */
function run(q, job) {
  q.running += 1;
  job.begun = true;
  const giveUp = new AbortController();
  const timer = setTimeout(() => {
    pause(q);
    job.no(new Error(LATE));
    giveUp.abort();
    free();
  }, WAIT_MS);
  timer.unref();
  const free = () => {
    clearTimeout(timer);
    q.running -= 1;
    next(q);
  };
  // Async, so a draw that throws at once is a failed one too.
  (async () => job.draw(giveUp.signal))()
    .then((p) => {
      if (giveUp.signal.aborted) return;
      q.pausedTo = 0;
      job.ok(p);
    }, job.no)
    .finally(() => {
      if (!giveUp.signal.aborted) free();
    });
}

/** After a capture that hung: those still waiting go on without. @param {Queue} q */
function pause(q) {
  q.pausedTo = Date.now() + PAUSE_MS;
  for (const job of q.waiting.filter((j) => !j.asked)) job.no(new Error(PAUSED));
  q.waiting = q.waiting.filter((j) => j.asked);
}
