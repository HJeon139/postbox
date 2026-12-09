/** @param {HTMLElement} el @param {string|null} at */
export function workTarget(el, at) {
  const sec = at ? el.querySelector(`#${CSS.escape(at)}`) : null;
  sec?.setAttribute('tabindex', '-1');
  return /** @type {HTMLElement} */ ((at && el.querySelector(`#wsum-${CSS.escape(at)}`)) || sec || el);
}
