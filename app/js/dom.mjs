// Tiny DOM helpers. Text always goes in as text nodes; the only HTML strings inserted come from
// shared/markdown.mjs, which escapes everything an agent wrote.

/** HTML that Postbox made itself (renderMarkdown’s output). h() sets innerHTML only from these. */
class TrustedHtml {
  constructor(s) {
    this.s = s;
  }
}
export const trusted = (s) => new TrustedHtml(String(s));

/**
 * h('button.btn.sm', { onclick, 'aria-label': 'Close' }, 'Close')
 * Props starting with "on" become listeners; class/className, style (object), dataset and hidden are
 * handled; everything else is an attribute. Children may be strings, nodes, arrays, null or false.
 */
export function h(tag, props, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    children.unshift(props);
    props = null;
  }
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class' || k === 'className') el.className = [el.className, v].filter(Boolean).join(' ');
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    // Agent data that lands in the props slot by mistake is a plain object: its html becomes text, never markup.
    // lint-allow dom: a TrustedHtml is only ever renderMarkdown() output, which escapes everything an agent wrote.
    else if (k === 'html') v instanceof TrustedHtml ? (el.innerHTML = v.s) : el.append(String(v));
    else if (k === 'value' && 'value' in el) el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'open' || k === 'selected') el[k] = !!v;
    // lint-allow dom: prop names come from Postbox’s own h() calls, never from agent data.
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false || c === true) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Replaces an element’s children, skipping null, false and nested arrays the way h() does. */
export function fill(el, ...children) {
  el.replaceChildren();
  return append(el, children);
}

/** The longest a press holds off a repaint (#898), so a press that rests on a panel doesn’t freeze what it shows. */
const HOLD_MS = 3000;
/** How long after a touch lifts its click may still come: the browser sends a tap’s click in a later task. */
const TAP_MS = 350;
const TEXT_FIELD = 'input, textarea, [contenteditable]';

/** Whether a keydown starts a press: Space, which clicks on its keyup, on a control and not in a text field. @param {KeyboardEvent} e */
export const spaceStartsPress = (e) => e.key === ' ' && !e.repeat && !(e.target instanceof Element && e.target.closest(TEXT_FIELD));

/** The touch points down on the page, from the first press watch on (pressEnds). @type {Set<number> | null} */
let touches = null;
/** Counts touch points as they go down and lift. Its listeners go on before any watch’s, so a lift is counted first. */
function touchesDown() {
  if (touches) return touches;
  const down = (touches = new Set());
  const opts = { capture: true };
  addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch') return;
      // The first finger of a gesture: no other is down, so a lift the page never heard leaves nothing behind.
      if (e.isPrimary) down.clear();
      down.add(e.pointerId);
    },
    opts,
  );
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (e) => down.delete(/** @type {PointerEvent} */ (e).pointerId), opts);
  return down;
}

/**
 * When a press ends: just after the click it ends in, which the browser dispatches after a mouse’s pointerup, a tap’s
 * mouseup and Space’s keyup; just after a pointercancel; TAP_MS after a touch’s last finger lifts with no click; or
 * HOLD_MS after it began, whichever comes first. start() begins watching; called again while one is down, for another
 * press its caller heard, it stops a lifted touch’s TAP_MS timer from ending that press. ended() runs once it all ends.
 * One press watch serves the panels’ repaints (heldPaint), a running reply’s live refill (live-press.mjs, #1616), and
 * what after-press.mjs holds (#2705, #2726, #2727).
 * @param {() => void} ended
 */
export function pressEnds(ended) {
  /** @type {AbortController | null} */
  let hold = null;
  let bound = 0;
  let tap = 0;
  const fingers = touchesDown();
  const end = () => {
    hold?.abort();
    hold = null;
    clearTimeout(bound);
    clearTimeout(tap);
    ended();
  };
  return {
    down: () => hold !== null,
    start() {
      // Another press this watch hears, while one is down: a second touch, Space or a mouse soon after a touch with
      // no click. It’s down, so the last touch’s timer mustn’t end it.
      if (hold) {
        clearTimeout(tap);
        return;
      }
      hold = new AbortController();
      const opts = { capture: true, signal: hold.signal };
      const after = () => setTimeout(end);
      // A mouse press may come as mouse events alone, with no pointer events, as in Firefox with touch emulated.
      for (const type of ['pointercancel', 'mouseup']) window.addEventListener(type, after, opts);
      // A touch’s click isn’t sent with its pointerup: it comes later, with the mouse events the browser makes for a
      // tap. So a touch ends at that mouseup, or TAP_MS after the last finger lifts when it wasn’t a tap.
      const up = (/** @type {PointerEvent} */ e) => {
        if (e.pointerType !== 'touch') return after();
        // Another finger is still down: the timer starts as the last one lifts.
        if (fingers.size) return;
        clearTimeout(tap);
        tap = window.setTimeout(end, TAP_MS);
      };
      window.addEventListener('pointerup', up, opts);
      window.addEventListener('keyup', (e) => e.key === ' ' && after(), opts);
      bound = window.setTimeout(end, HOLD_MS);
    },
  };
}

/**
 * Wraps a panel’s paint so a press in root holds it until the press ends (#898). A repaint replaces root’s buttons, and
 * a press that began on one and ends on its replacement isn’t a click to the browser, so it was lost. While a pointer
 * is down in root, or Space (which clicks on its keyup) is down on a control there, a paint waits; the press’s end
 * paints once (pressEnds). One that ends after root has left the page paints nothing. Returns the paint to call.
 * @param {HTMLElement} root  @param {() => void} paint
 * @returns {() => void}
 */
export function heldPaint(root, paint) {
  let pending = false;
  const press = pressEnds(() => {
    const due = pending && root.isConnected;
    pending = false;
    if (due) paint();
  });
  for (const type of ['pointerdown', 'mousedown']) root.addEventListener(type, press.start);
  root.addEventListener('keydown', (e) => spaceStartsPress(e) && press.start());
  return () => {
    if (press.down()) pending = true;
    else paint();
  };
}

/** Dims a control and says why, or lets it work again. @param {HTMLElement} el @param {string} why  empty when it works */
export function dim(el, why) {
  el.setAttribute('aria-disabled', String(Boolean(why)));
  if (why) el.setAttribute('aria-description', why);
  else el.removeAttribute('aria-description');
  el.title = why;
}

export const icon = (name, extra = '') => h(`span.i.i-${name}${extra ? '.' + extra : ''}`, { 'aria-hidden': 'true' });

export const $ = (sel, root = document) => root.querySelector(sel);
/** @param {string} sel @param {Document | Element} [root] */
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// One formatter each, made once: a toLocale*String call builds its formatter every time, which cost about 1.2 s of a
// switch into a 10,000-item room (#866). They keep the time zone the page loaded with, until it reloads.
// A time follows the browser’s locale and clock, “12:30 AM” or “00:30”, not a 24-hour clock for everyone (#535). A
// 24-hour clock keeps its leading zero, as “00:30” is written; a 12-hour one has none, as “9:05 AM” is.
const CYCLE = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
/** The hour and minute of a time on the browser’s clock, for any formatter of a time of day. */
export const CLOCK = /** @type {const} */ ({ hour: CYCLE === 'h23' || CYCLE === 'h24' ? '2-digit' : 'numeric', minute: '2-digit' });
const TIME = new Intl.DateTimeFormat(undefined, CLOCK);
const DAY = new Intl.DateTimeFormat('en-US', { weekday: 'long', day: 'numeric', month: 'long' });

/** A time on the browser’s clock: 2:05 PM, or 14:05. @param {number | undefined} ms */
export function timeOf(ms) {
  return TIME.format(ms);
}
/** A day as Friday, November 6. @param {number | undefined} ms */
export function dayOf(ms) {
  return DAY.format(ms);
}
export function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  return hr < 24 ? `${hr} h ago` : dayOf(ms);
}
export const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/**
 * Keyed list reconciliation: reuses nodes by key so rings keep animating and focus stays put. Nodes that leave go
 * first, so the ones that stay aren’t moved past them; and moving a node drops focus inside it, so it’s given back
 * (#597 review: a row leaving above the focused one).
 */
export function syncList(container, items, key, create, update) {
  const existing = new Map([...container.children].filter((c) => c.dataset.key).map((c) => [c.dataset.key, c]));
  const keep = new Set(items.map((item) => String(key(item))));
  for (const [k, n] of existing)
    if (!keep.has(k)) {
      n.remove();
      existing.delete(k);
    }
  const had = container.contains(document.activeElement) ? document.activeElement : null;
  /** @type {Node | null} */
  let prev = null;
  for (const item of items) {
    const k = String(key(item));
    let node = existing.get(k);
    if (node) {
      existing.delete(k);
      update?.(node, item);
    } else {
      node = create(item);
      node.dataset.key = k;
    }
    const next = prev ? prev.nextSibling : container.firstChild;
    if (node !== next) container.insertBefore(node, next);
    prev = node;
  }
  if (had instanceof HTMLElement && had.isConnected && document.activeElement !== had) had.focus({ preventScroll: true });
}
