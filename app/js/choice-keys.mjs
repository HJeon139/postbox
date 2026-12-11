// A choice’s keys: the arrow keys move between its options, and 1–9 pick one in a single choice.

/**
 * @param {HTMLElement} node  the choice block @param {HTMLElement} chips  its options @param {boolean} [multiple]
 */
export function choiceKeys(node, chips, multiple) {
  chips.addEventListener('keydown', (e) => {
    const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!dir) return;
    const all = [...chips.querySelectorAll('.chip')];
    const i = all.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    all[(i + dir + all.length) % all.length].focus();
  });
  node.addEventListener('keydown', (e) => {
    if (multiple || e.target.matches('input, textarea') || !/^[1-9]$/.test(e.key)) return;
    const btn = chips.querySelector(`[data-n="${e.key}"]`);
    if (btn) {
      e.preventDefault();
      btn.click();
    }
  });
}
