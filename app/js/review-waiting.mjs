// A review’s open comments and the person’s addressed ones, and the way to each (#2217, designs/review-cases.md, “What needs you, and
// Approve”): a button at the start of the review’s controls that counts the open comments, and the person’s own that its
// agent addressed, and lists them in the app’s menu. A row goes to its comment in the draft.

import { authorName } from '/shared/review-comments.mjs';
import { h, icon } from './dom.mjs';
import { standIn } from './review-asks.mjs';
import { isMine, mineAddressed } from './review-offers.mjs';
import { firstWords, setOpen } from './review-one-line.mjs';
import { backToThread } from './review-revisions.mjs';
import { whereOf } from './review-threads.mjs';
import { countsOf } from './review-whole.mjs';
import { openMenu } from './ui.mjs';

/** Goes to a thread in the draft: opened, in view, with focus on its line. @param {any} item @param {any} ctx @param {string} id */
function goTo(item, ctx, id) {
  setOpen(item.id, id);
  /** @type {HTMLElement | null | undefined} */ (backToThread(item, ctx, id)?.querySelector('.rv-one'))?.focus();
}

/** The gap between the menu and its button, and between it and the window’s edge, in px. */
const GAP = 6;
const EDGE = 8;
/** Puts the menu above its button, or below where there’s more room, no taller than that room. @param {HTMLElement} menu @param {HTMLElement} button */
function beside(menu, button) {
  const { top, bottom } = button.getBoundingClientRect();
  const [above, below] = [top - GAP - EDGE, innerHeight - bottom - GAP - EDGE];
  const up = above >= Math.min(below, menu.offsetHeight);
  Object.assign(menu.style, {
    maxHeight: `min(440px, ${up ? above : below}px)`,
    top: up ? '' : `${bottom + GAP}px`,
    bottom: up ? `${innerHeight - top + GAP}px` : '',
  });
}

/**
 * The button, “2 open, 2 of yours addressed”, or null when nothing waits. Others’ addressed comments are their starters’
 * to settle, so they aren’t counted. @param {any} item @param {any} b  the draft’s block @param {any[]} threads  those the draft shows @param {any} ctx
 */
export function waitingButton(item, b, threads, ctx) {
  // The person’s own first, then by line.
  const byPlace = (/** @type {any} */ x, /** @type {any} */ y) => Number(isMine(y)) - Number(isMine(x)) || (x.line ?? 0) - (y.line ?? 0);
  const open = threads.filter((t) => t.status === 'open').sort(byPlace);
  const addressed = mineAddressed(threads).sort(byPlace);
  // While some aren’t here yet, the review’s own counts.
  const n = countsOf(item) ?? { open: open.length, mine: addressed.length };
  if (!n.open && !n.mine) return null;
  const row = (/** @type {any} */ t) => ({
    label: t.comments[0].missing ? whereOf(t, { b }) : `${authorName(t.comments[0].author).replace(/^@/, '')} · ${whereOf(t, { b })}`,
    desc: t.comments[0].missing ? standIn(item) : firstWords(t),
    run: () => goTo(item, ctx, t.id),
  });
  const list = (/** @type {string} */ heading, /** @type {any[]} */ of) => (of.length ? [{ heading }, ...of.map(row)] : []);
  const unlisted = n.open + n.mine - open.length - addressed.length;
  const rest = unlisted > 0 ? [{ heading: `${unlisted} more not loaded yet` }] : [];
  const rows = () => [...list('Open', open), ...list('Yours, addressed', addressed), ...rest];
  const show = (/** @type {any} */ e) => {
    const menu = openMenu(e.currentTarget, rows(), { label: 'Open comments, and yours addressed', className: 'versions', placement: 'above' });
    if (menu) beside(menu, e.currentTarget);
  };
  return h(
    'button.btn.sm.rv-waiting',
    { type: 'button', id: `rv-waiting-${item.id}`, 'data-part': 'waiting', 'aria-haspopup': 'menu', onclick: show },
    h('span', [n.open ? `${n.open} open` : '', n.mine ? `${n.mine} of yours addressed` : ''].filter(Boolean).join(', ')),
    icon('down', 'i-sm'),
  );
}
