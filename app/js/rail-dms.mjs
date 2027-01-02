// The rail’s direct messages, under a heading that folds them (#2964). They start open, and only the person folds or
// opens them; the choice is remembered, as the hidden rail’s is (rail-collapse.mjs).

import { h, icon, syncList } from './dom.mjs';
import { needsYouIn, row, unreadOf, updateRow } from './rail-row.mjs';

const KEY = 'pb-rail-dms';

function folded() {
  try {
    return localStorage.getItem(KEY) === 'folded';
  } catch {
    return false;
  }
}

/**
 * The section: its heading and its rows, made once and kept, so the heading holds the focus through a repaint.
 * @param {string | null} threadId  the open conversation, whose row shows while the rest are folded @param {() => void} onNew
 */
export function directMessages(threadId, onNew) {
  /** @type {any[]} */
  let threads = [];
  let fold = folded();
  const chevron = h('span.rail-chevron');
  const marks = h('span.rail-marks');
  const button = h(
    'button.rail-fold',
    { type: 'button', 'aria-controls': 'rail-dms', onclick: () => toggle() },
    chevron,
    h('span.label', 'Direct messages'),
    marks,
  );
  const add = h('button.btn.ghost.icon.sm', { type: 'button', 'aria-label': 'New conversation', onclick: onNew }, icon('plus'));
  const list = h('div', { id: 'rail-dms' });

  /** The heading: while folded, how many there are, and that one out of sight needs the person, or else what’s unread. */
  const refresh = () => {
    const hidden = fold ? threads.filter((t) => t.id !== threadId) : [];
    const needs = hidden.some(needsYouIn);
    const unread = needs ? 0 : hidden.reduce((sum, t) => sum + unreadOf(t), 0);
    const sig = JSON.stringify([fold, threads.length, needs, unread]);
    if (button.dataset.sig === sig) return;
    button.dataset.sig = sig;
    button.setAttribute('aria-expanded', String(!fold));
    chevron.replaceChildren(icon(fold ? 'right' : 'down', 'i-sm'));
    marks.replaceChildren(
      ...(fold ? [h('span.small.dim', String(threads.length))] : []),
      ...(needs ? [h('span.g.g-needs', { role: 'img', 'aria-label': 'needs you', title: 'needs you' })] : []),
      ...(unread ? [h('span.badge', { 'aria-label': `${unread} unread` }, String(unread))] : []),
    );
  };
  const paint = (/** @type {any[]} */ now) => {
    threads = now;
    syncList(
      list,
      fold ? threads.filter((t) => t.id === threadId) : threads,
      (t) => t.id,
      (t) => row(t, threadId),
      (n, t) => updateRow(n, t, threadId),
    );
    refresh();
  };
  function toggle() {
    fold = !fold;
    try {
      localStorage.setItem(KEY, fold ? 'folded' : 'open');
    } catch {}
    paint(threads);
  }
  return { head: h('div.rail-sec', button, add), list, paint, refresh };
}
