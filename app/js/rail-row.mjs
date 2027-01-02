// A conversation’s row in the rail, and its place in the phone’s strip of rings: who is in it, the most urgent state among
// them, and what’s unread. A row is updated in place, so its rings keep turning.

import { isMock, mockMarker } from './agent-facts.mjs';
import { busy, S, sessionsOf } from './client.mjs';
import { fill, h, icon } from './dom.mjs';
import { needsAnother } from './needs-mine.mjs';
import { ringFor, stateWordOf } from './ring.mjs';
import { railWord } from './room-line-view.mjs';
import { threadState } from './thread-state.mjs';

/**
 * Refreshes each rail row’s text (state word, unread) in place, which is cheap. True when a row’s conversation is gone,
 * so the rail needs a whole repaint. @param {HTMLElement} el @param {string | null} threadId  the open conversation
 */
export function refreshRows(el, threadId) {
  let gone = false;
  const rows = /** @type {NodeListOf<HTMLElement>} */ (el.querySelectorAll('a.row[data-thread]'));
  for (const n of rows) {
    const t = S().threads[n.dataset.thread ?? ''];
    if (t) updateRow(n, t, threadId);
    else gone = true;
  }
  return gone;
}

function rings(t) {
  const ses = sessionsOf(t.id).filter((x) => !x.retiredFork);
  const make = (se, size) => {
    const r = ringFor(se, size);
    r.dataset.session = se.id;
    return r;
  };
  return t.kind === 'room'
    ? h(
        'span.stack',
        ses.slice(0, 4).map((se) => make(se, 'xs')),
      )
    : ses[0]
      ? make(ses[0], 'sm')
      : h('span');
}

/** Whether the most urgent of a conversation’s agents needs the one looking. @param {any} t */
export function needsYouIn(t) {
  const lead = threadState(t);
  return Boolean(lead?.state === 'needs' && !needsAnother(lead));
}

/** How many of a conversation’s messages are unread. @param {any} t @returns {number} */
export const unreadOf = (t) => sessionsOf(t.id).reduce((sum, x) => sum + (x.retiredFork ? 0 : (x.unread ?? 0)), 0);

const busyOrNeeds = (se) => busy(se) || se.state === 'needs' || se.state === 'stopping';

export function row(t, active) {
  const n = h('a.row', { href: `#/t/${t.id}`, dataset: { thread: t.id } });
  updateRow(n, t, active, true);
  return n;
}

export function updateRow(n, t, active, fresh = false) {
  const ses = sessionsOf(t.id).filter((x) => !x.retiredFork);
  // Its state counts its side threads (#121): an agent at work in one shows here, and says where.
  const lead = threadState(t);
  const main = lead && ses.includes(lead) ? lead : (ses[0] ?? lead);
  const away = lead && (lead.sideTurn || !ses.includes(lead)) && busyOrNeeds(lead);
  const unread = unreadOf(t);
  if (t.id === active) n.setAttribute('aria-current', 'page');
  else n.removeAttribute('aria-current');
  const named = t.kind === 'room' ? ses : main ? [main] : [];
  const who = named.length ? named.flatMap((x, i) => [i ? ', ' : '', x.handle, mockMarker(x)]) : '—';
  const says = lead ? railWord(t, stateWordOf(lead)) : '';
  const state = away ? `${says} in a side thread` : says;
  const needs = needsYouIn(t);
  // Where it works is an arrow, as Threads has: the words would fill the line, so they’re only read out.
  const word = away ? [' · ', icon('thread', 'i-sm'), ` ${says}`, h('span.sr-only', ' in a side thread')] : ` · ${says}`;
  const sig = JSON.stringify([t.title, named.map((x) => [x.handle, isMock(x)]), state, needs, unread, ses.map((x) => x.id)]);
  if (!fresh && n.dataset.sig === sig) return;
  n.dataset.sig = sig;
  const oldRings = n.querySelector('.ring-slot');
  const slot = oldRings && n.dataset.members === ses.map((x) => x.id).join(',') ? oldRings : h('span.ring-slot', rings(t));
  n.dataset.members = ses.map((x) => x.id).join(',');
  fill(
    n,
    slot,
    h('span.name', h('span', t.title), h('span.sub', h('span.who', who), state && !needs ? h('span.state-word', { title: away ? state : null }, word) : null)),
    // At the row’s end, where no list of names cuts it short.
    needs ? h('span.g.g-needs', { role: 'img', 'aria-label': state, title: state }) : null,
    unread ? h('span.badge', { 'aria-label': `${unread} unread` }, String(unread)) : null,
  );
}

export function stripItem(x, active) {
  const unread = unreadOf(x);
  return h(
    'a',
    { href: `#/t/${x.id}`, 'aria-current': x.id === active ? 'page' : null },
    rings(x),
    unread ? h('span.badge', String(unread)) : null,
    h('span', x.title),
  );
}
