// This module makes one press send one request (#2102; designs/architecture/front-end.md, “A press shows at once”). It
// holds the clicked control until its api() write fails, or succeeds and the stream brings its change, HOLD_MS at most,
// using aria-busy and aria-disabled (never `disabled`, which drops keyboard focus). Layout stability under a double
// press is press-still.mjs’s.

/** What a click that writes can land on. */
const CONTROL = 'button, [role="button"], [role="menuitem"], [role="radio"], a.btn';

/** The control whose click is being dispatched now. @type {HTMLElement | null} */
let clicked = null;
/** How many writes each pressed control still waits on. @type {WeakMap<HTMLElement, number>} */
const waits = new WeakMap();

// Ahead of every handler: a press on a control still waiting on its last one goes nowhere.
addEventListener(
  'click',
  (e) => {
    const b = e.target instanceof Element ? e.target.closest(CONTROL) : null;
    if (!(b instanceof HTMLElement)) return;
    if (waits.get(b)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    clicked = b;
    // The click’s handlers run in this task; a write made after it isn’t this press’s.
    setTimeout(() => {
      if (clicked === b) clicked = null;
    }, 0);
  },
  true,
);

/** What runs once each control’s presses are no longer held, for afterPress. @type {WeakMap<HTMLElement, (() => void)[]>} */
const onFree = new WeakMap();

/**
 * Calls fn once no press of b waits on its write, at once when none does: for a control a longer hold also dims
 * (step-hold.mjs), which turns it on only once this one lets it go too, so it looks on exactly when a press sends.
 * @param {HTMLElement} b @param {() => void} fn
 */
export function afterPress(b, fn) {
  if (!waits.get(b)) return fn();
  onFree.set(b, [...(onFree.get(b) ?? []), fn]);
}

/** How long a pressed control waits for the stream to bring its write’s change, once the write is answered. */
const HEARD_MS = 1000;
/**
 * How long a control is held for a write with no answer: past it the control is free again, as it was before #2102,
 * where a write the server never answers would hold it for good. The write itself isn’t canceled.
 */
export const HOLD_MS = 10_000;

/**
 * Resolves once the stream has brought an event past `seq`, or after HEARD_MS: the change a write made, as the page
 * hears it. @param {Stream} stream @param {number} seq  the page’s place when the write went
 */
function heardPast(stream, seq) {
  return new Promise((done) => {
    if (stream.seq > seq) return done(undefined);
    const finish = () => {
      clearTimeout(timer);
      off();
      done(undefined);
    };
    const timer = setTimeout(finish, HEARD_MS);
    const off = stream.on(() => stream.seq > seq && finish());
  });
}

/** @typedef {{ seq: number, on: (fn: (change: any) => void) => () => void }} Stream  the page’s place in the stream, as client.mjs keeps it */

/**
 * Holds the control whose click made this write until it’s answered: busy from the press; free at once when the write
 * fails, so what its handler says stands beside a control that works; and after it succeeds, once the stream has
 * brought the page the change the write made, which usually draws the control again or takes it away. Never longer
 * than HOLD_MS. Returns the write.
 * @template T @param {Promise<T>} write @param {Stream} stream
 * @returns {Promise<T>}
 */
export function holdPress(write, stream) {
  const b = clicked;
  if (!b) return write;
  const seq = stream.seq;
  // By its value: a control that always carries aria-disabled="false" (manage-list.mjs) still dims while it’s held.
  const wasDisabled = b.getAttribute('aria-disabled') === 'true';
  const before = b.getAttribute('aria-disabled');
  waits.set(b, (waits.get(b) ?? 0) + 1);
  b.setAttribute('aria-busy', 'true');
  if (!wasDisabled) b.setAttribute('aria-disabled', 'true');
  let held = true;
  const free = () => {
    if (!held) return;
    held = false;
    clearTimeout(deadline);
    const left = (waits.get(b) ?? 1) - 1;
    waits.set(b, left);
    if (left > 0) return;
    b.removeAttribute('aria-busy');
    if (!wasDisabled) {
      if (before === null) b.removeAttribute('aria-disabled');
      else b.setAttribute('aria-disabled', before);
    }
    const then = onFree.get(b) ?? [];
    onFree.delete(b);
    for (const fn of then) fn();
  };
  const deadline = setTimeout(free, HOLD_MS);
  write.then(() => heardPast(stream, seq).then(free), free);
  return write;
}
