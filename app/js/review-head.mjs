// A review’s header and the lines under it: its state and whom it waits on (review-standing.mjs), Preview, Lines or Changes, the revision menu, full screen, and what is
// compared or which older revision is on screen. Moved out of app/js/review.mjs, whose renderer is long.

import { h, icon } from './dom.mjs';
import { canCompare, loadBefore, movedOn, redraw, revisionMenu, viewedNote } from './review-revisions.mjs';
import { standingLine, standingTags } from './review-standing.mjs';
import { fullScreen, seg, setView } from './review-view.mjs';
import { jumpTo } from './view-jump.mjs';

const FORMATS = /** @type {Record<string, string>} */ ({ markdown: 'Markdown', code: 'Code', app: 'App' });

/**
 * The views of the draft: how it reads, line by line, and what this revision changed. Changes is there from the first
 * revision, dimmed until there’s something to compare, so the others never move.
 * @param {any} b @param {any} d  the person’s draft, which keeps the view on an older revision too
 * @param {{ item: any, mode: string, isDiff: boolean, compared: any, past: any, ctx: any, rerender: () => HTMLElement }} at
 */
function viewChoice(b, d, { item, mode, isDiff, compared, past, ctx, rerender }) {
  const choose = (/** @type {string} */ v) => {
    setView(item, d, v === 'preview' ? 'preview' : 'lines');
    if (v === 'preview' || past) return rerender();
    d.view = v === 'changes' ? 'diff' : 'plain';
    if (v === 'changes' && !compared) {
      const went = movedOn();
      void loadBefore(item, b, ctx.threadId).then((came) => {
        const node = came ? redraw(item, ctx) : null;
        if (!went()) toFirstChange(node);
      });
    }
    const node = rerender();
    // After the frame that gives the choice its focus back, which would scroll the page to it (block-focus.mjs).
    if (v === 'changes') requestAnimationFrame(() => toFirstChange(node));
    return node;
  };
  /** @type {[string, string, boolean?][]} */
  const views = [
    ['lines', 'Lines'],
    ['changes', 'Changes', Boolean(past) || !(compared || canCompare(item, b))],
  ];
  if (b.format === 'markdown') views.unshift(['preview', 'Preview']);
  const plain = mode === 'preview' ? 'preview' : 'lines';
  return seg('View', views, isDiff ? 'changes' : plain, choose);
}

/** The first change can be far down a long draft, and a person who asks for the changes wants to see one. @param {HTMLElement | null} node */
function toFirstChange(node) {
  const changed = node?.querySelector('.rv-line.add, .rv-line.del, .rv-u.add, .rv-u.del, .rv-u.mod');
  const at = changed?.querySelector('.g-ln') ?? changed;
  const box = at?.getBoundingClientRect();
  if (box && (box.top < 0 || box.bottom > innerHeight * 0.8)) jumpTo(/** @type {Element} */ (at));
}

/**
 * The review’s box with its header. full is null for an app review, whose app has its own.
 * @param {any} b  what’s drawn: the draft, or an older revision @param {any} d  the person’s draft
 * @param {{ item: any, mode: string, isDiff: boolean, compared: any, past: any, ctx: any, head: any, rerender: () => HTMLElement }} at
 * @returns {{ box: HTMLElement, node: HTMLElement }}
 */
export function reviewBox(b, d, at) {
  const { item, past, compared, isDiff, ctx, head, rerender } = at;
  const full = b.format === 'app' ? null : fullScreen(item.id, rerender);
  const views = b.format === 'app' ? [] : [viewChoice(b, d, at)];
  const [hd, titleId] = head(b, [...views, revisionMenu(item, item.block, ctx), full?.btn], `Review · ${FORMATS[b.format]}`);
  const title = hd.querySelector('.title');
  title.classList.add('mono');
  title.style.fontSize = '13px';
  // The title, the state and whom it waits on are one group, which gives way, so no control moves as they change. The
  // controls are another, which goes to a row of its own whole (block-close.mjs adds Dismiss to it).
  const standing = standingTags(item, { past: Boolean(past), titleId });
  title.title = title.textContent;
  const kind = hd.querySelector('.kind');
  const controls = [...hd.children].filter((el) => el !== title && el !== kind);
  hd.replaceChildren(h('div.rv-lead', h('div.rv-standing', title, ...standing.tags), kind), h('div.rv-controls', controls));
  const since = isDiff
    ? h('div.app-note', icon('edit'), h('span', compared.revision > 0 ? `Changes since revision ${compared.revision}` : 'Changes since the text before it'))
    : null;
  // A review takes the transcript’s width (#179); box is what goes full screen.
  const box = h('div.rv-box', hd, standingLine(item), past ? viewedNote(item, item.block, past, ctx) : since);
  const node = h('div.rv-wide', { 'aria-labelledby': standing.labelledBy }, box);
  for (const el of [node, box]) standing.mark(el);
  full?.fit(node, box, standing.labelledBy);
  return { box, node };
}
