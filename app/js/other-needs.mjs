// The rail’s first line: the other projects whose agents need the person (#2964). One project has its name and a link to
// it; two or more share one line with a count, which opens the places menu, so they never push the sidebar down.

import { needsYou, S } from './client.mjs';
import { h } from './dom.mjs';
import { openPlaces } from './places-menu.mjs';

const glyph = () => h('span.g.g-needs', { 'aria-hidden': 'true' });

/** How many agents need the person in each other project that has any. @param {string} projectId @returns {[any, number][]} */
function needsElsewhere(projectId) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const se of needsYou()) {
    const id = S().threads[se.threadId]?.projectId;
    if (id !== projectId && S().projects[id]) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts].map(([id, n]) => [S().projects[id], n]);
}

/** @param {(tab: string) => void} openSettings  for the menu’s Manage projects… */
export function otherNeeds(openSettings) {
  let here = '';
  const count = h('span.badge.urgent');
  // Made once and kept, so it holds the focus and its menu through a repaint.
  const many = h(
    'button.row',
    { type: 'button', id: 'other-projects', 'aria-haspopup': 'menu', style: { minHeight: '32px' }, onclick: () => openPlaces(many, here, openSettings) },
    glyph(),
    h('span.name.small', 'Other projects'),
    count,
  );
  const el = h('div', { hidden: true });
  const paint = (/** @type {string} */ projectId) => {
    here = projectId;
    const found = needsElsewhere(projectId);
    const sig = JSON.stringify(found.map(([p, n]) => [p.id, p.name, n]));
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    el.hidden = !found.length;
    const total = found.reduce((sum, [, n]) => sum + n, 0);
    count.textContent = String(total);
    count.setAttribute('aria-label', `${total} agents need you`);
    if (found.length > 1) {
      if (many.parentNode !== el) el.replaceChildren(many);
      return;
    }
    el.replaceChildren(
      ...found.map(([p, n]) =>
        h('a.row', { href: `#/p/${p.id}`, style: { minHeight: '32px' } }, glyph(), h('span.name.small', `${p.name} · ${n} need${n === 1 ? 's' : ''} you`)),
      ),
    );
  };
  return {
    el,
    paint,
    /** Keeps a line that shows true as agents change. It comes and goes only with the rail’s own repaint, as rows move then. */
    refresh: () => !el.hidden && needsElsewhere(here).length && paint(here),
  };
}
