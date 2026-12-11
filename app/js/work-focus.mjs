// Loading a work page can put the link’s destination into the view after the pane has given focus
// to its fallback. Transfer that focus only while the fallback still owns it.

/** @param {HTMLElement} el @param {string|null} at */
export function workTarget(el, at) {
  const sec = at ? el.querySelector(`#${CSS.escape(at)}`) : null;
  sec?.setAttribute('tabindex', '-1');
  return /** @type {HTMLElement} */ ((at && el.querySelector(`#wsum-${CSS.escape(at)}`)) || sec || el);
}

/** @param {HTMLElement} el @param {string|null} at @param {() => void} paint */
export function paintWork(el, at, paint) {
  paint();
  if (document.activeElement === el) workTarget(el, at).focus();
}
