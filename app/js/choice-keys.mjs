// A choice’s keys: the arrow keys move between its options, and 1–9 pick one in a single choice. A review’s verdicts
// take the arrow keys too.

/** The arrow keys move focus between a group’s options, around its ends. @param {HTMLElement} group @param {string} option  a selector */
export function arrowKeys(group, option) {
  group.addEventListener('keydown', (e) => {
    const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!dir) return;
    const all = /** @type {HTMLElement[]} */ ([...group.querySelectorAll(option)]);
    const i = all.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    if (i < 0) return;
    e.preventDefault();
    all[(i + dir + all.length) % all.length].focus();
  });
}

/**
 * @param {HTMLElement} node  the choice block @param {HTMLElement} chips  its options @param {boolean} [multiple]
 */
export function choiceKeys(node, chips, multiple) {
  arrowKeys(chips, '.chip');
  node.addEventListener('keydown', (e) => {
    if (multiple || /** @type {Element} */ (e.target).matches('input, textarea') || !/^[1-9]$/.test(e.key)) return;
    const btn = /** @type {HTMLElement | null} */ (chips.querySelector(`[data-n="${e.key}"]`));
    if (btn) {
      e.preventDefault();
      btn.click();
    }
  });
}
