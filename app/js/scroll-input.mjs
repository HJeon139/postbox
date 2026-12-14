// Input of yours that can scroll the page: a wheel turn, a touch, a press on the scrollbar, or a scroll key outside a
// field. A click into the composer, or typing there, isn’t. Moved from view-smooth.mjs.

export const INPUTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

/** What takes a key itself, so it doesn’t scroll the page: a field, and a button that Space presses. @param {KeyboardEvent} e */
const takesKey = ({ target, key }) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest(key === ' ' ? 'input, textarea, select, button' : 'input, textarea, select') !== null);

/** Whether this input can scroll the page. @param {Event} e */
export function canScroll(e) {
  if (e.type === 'pointerdown') return e.target === document.documentElement;
  if (e.type === 'keydown') return SCROLL_KEYS.has(/** @type {KeyboardEvent} */ (e).key) && !takesKey(/** @type {KeyboardEvent} */ (e));
  return true;
}
