// A press on a review thread’s line or button counts though an update lands before the mouse comes up (#2217). The
// update draws the review anew, perhaps in another place, so the button pressed is gone, and the browser fires no click.
// The panels hold their repaint under a press (heldPaint, dom.mjs); a review’s update also moves it to the newest
// point, which can’t wait. So the press goes to the same button drawn anew, wherever it is, unless the pointer moved
// off to take the press back.

/** How far the pointer moves, in px, before it has left where it pressed: a hand at rest moves it this much. */
const SAME_PX = 6;

/** What a thread’s button says: its line’s words change with each reply. @param {Element} el */
const labelOf = (el) => (el.matches('.rv-one') ? 'its line' : el.textContent);
/** The buttons of the thread a button is in that say the same: several drafts each have Edit. @param {Element} thread @param {string | null} label */
const alike = (thread, label) => [...thread.querySelectorAll('button')].filter((b) => labelOf(b) === label);

/** The button the mouse went down on, and how it’s found again. @type {{ el: Element, x: number, y: number, again: () => HTMLButtonElement | undefined } | null} */
let down = null;

/** @param {MouseEvent} e */
function pressed(e) {
  down = null;
  const el = e.button === 0 && e.target instanceof Element ? e.target.closest('[data-block-item] [data-thread] button') : null;
  const thread = /** @type {HTMLElement | null | undefined} */ (el?.closest('[data-thread]'));
  const block = /** @type {HTMLElement | null | undefined} */ (el?.closest('[data-block-item]'));
  if (!el || !thread || !block) return;
  const label = labelOf(el);
  const at = alike(thread, label).indexOf(/** @type {HTMLButtonElement} */ (el));
  const where = `[data-block-item="${CSS.escape(block.dataset.blockItem ?? '')}"] [data-thread="${CSS.escape(thread.dataset.thread ?? '')}"]`;
  const again = () => {
    const now = document.querySelector(where);
    return now ? alike(now, label)[at] : undefined;
  };
  down = { el, x: e.clientX, y: e.clientY, again };
}

/** @param {MouseEvent} e */
function released(e) {
  const was = down;
  down = null;
  if (was && !was.el.isConnected && Math.hypot(e.clientX - was.x, e.clientY - was.y) <= SAME_PX) was.again()?.click();
}
addEventListener('mousedown', pressed, { capture: true });
addEventListener('mouseup', released, { capture: true });
