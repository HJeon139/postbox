// The side-thread line in a conversation: who asked whom, the agent at work there, and how many messages it holds.

import { whereNeeds } from '/shared/needs.mjs';
import { answerControl } from './answer-control.mjs';
import { client, liveSessions } from './client.mjs';
import { h, icon, plural } from './dom.mjs';
import { failedActions } from './failed-actions.mjs';
import { reach } from './open-threads.mjs';
import { ringFor, stateWordOf } from './ring.mjs';
import { jumpTo } from './view-jump.mjs';
import { mountFor } from './window-live.mjs';

/** @param {import('/shared/stored-types.mjs').SideLinkItem} it @param {{ threadId: string }} ctx */
export function sideLine(it, ctx) {
  const sideId = it.sideThreadId;
  if (!sideId) return h('div.col.sys-line', 'Side thread details are unavailable.');
  // The agent at work in it, with the ring and state word the sidebar rows use (#121), so the conversation shows
  // what’s running there without opening it.
  const at = sideActive(sideId);
  // What it waits on there, such as a failed turn’s card (#151): Open goes to it, and a failed turn has Retry here,
  // the agent failed or, once it worked again, waiting on the person for that turn’s message (#2646), not while it works.
  // Only a card that is in this thread (whereNeeds): an agent at work here may have left one open in its own room,
  // and Open looked for that one here, where the server has no such item (#2100’s review).
  const card = at && whereNeeds(client.state, at) === sideId ? (at.needs?.itemId ?? null) : null;
  const failed = (at?.state === 'failed' || at?.state === 'needs') && at.needs?.kind === 'failed' ? card : null;
  return h(
    'div.col.sys',
    { dataset: { sideSig: sideSig(at) } },
    h(
      'a.pill',
      {
        href: `#/t/${ctx.threadId}/side/${sideId}`,
        style: { textDecoration: 'none', borderColor: 'var(--accent)' },
        onclick: () => card && goToCard(card, 180, sideId),
      },
      at ? ringFor(at, 'xs') : icon('thread', 'i-sm'),
      h('b', it.from),
      ' asked ',
      h('b', it.to),
      at ? [' · ', h('b', at.handle), ` ${doing(at)}`] : null,
      ` · ${plural(it.count ?? 0, 'message')} · Open`,
    ),
    failed ? failedActions(sideId, failed, { name: `${at.handle}’s turn in the side thread`, focusAfter: 'a.pill' }) : null,
  );
}

/** Once the side thread’s panel has opened, scrolls to the card there and focuses what answers it. @param {string} itemId @param {number} frames @param {string | null} threadId */
function goToCard(itemId, frames = 180, threadId = null) {
  // The card’s side thread loads the range around it first, if the page hasn’t loaded it (#1155).
  if (threadId) {
    void reach(threadId, itemId).then(() => goToCard(itemId, frames));
    return;
  }
  const node = mountFor(itemId) ?? document.querySelector(`.sidepanel [data-key="${CSS.escape(itemId)}"]`);
  if (!node) {
    if (frames) requestAnimationFrame(() => goToCard(itemId, frames - 1));
    return;
  }
  jumpTo(node);
  answerControl(node).focus({ preventScroll: true });
}

/**
 * The session most worth showing in a side thread: one that needs you there, else one at work there; null when none
 * is. That’s a session whose turn is there, or one waiting on a card there, as a failed turn’s is once the turn has
 * ended (#151). A session at work elsewhere shows where it works, even with a card left open here.
 */
export function sideActive(sideId) {
  const rank = { needs: 4, failed: 3, tool: 2, gen: 2, think: 2, stopping: 1 };
  const waiting = (se) => (se.state === 'needs' || se.state === 'failed') && se.needs?.threadId === sideId;
  const here = liveSessions().filter((se) => rank[se.state] && ((se.sideTurn?.threadId ?? se.threadId) === sideId || waiting(se)));
  return here.sort((a, b) => rank[b.state] - rank[a.state])[0] ?? null;
}
export const sideSig = (se) => (se ? `${se.id}:${se.state}:${se.background === true}` : '');
/** “is calling tools”, “needs you”: what an agent is doing, after its name. */
export const doing = (se) => {
  if (se.state === 'needs') return stateWordOf(se).toLowerCase();
  return se.state === 'failed' ? 'failed' : `is ${stateWordOf(se).toLowerCase()}`;
};
