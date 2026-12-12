// Gives a control drawn again back the focus a redraw took. It’s where the person left it, so the view stays where it
// is: nothing scrolls to show it, not even from under the composer, as focus-clear.mjs does for one they went to
// (#2243).

/** @type {Element | null} */
let returning = null;

/** @param {HTMLElement} el */
export function giveBackFocus(el) {
  returning = el;
  el.focus({ preventScroll: true });
  returning = null;
}

/** Whether el is being given back its focus now, asked as its focusin is heard. @param {Element} el */
export const isGivenBack = (el) => el === returning;
