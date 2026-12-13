// Who needs you, where, and in what order (#285). The page’s ⌃J, its needs-you rings and rows, and the UAT’s check of
// where they land all read these rules, so they can’t disagree about which agent comes next.
import { itemOf } from './item-index.mjs';

/**
 * What a session can need you for. Every one makes its ring pulse, so every one counts (#285). A refused call isn't one:
 * the agent works around it, and its card only shows what happened (intent.md, principle 8).
 */
export const NEEDS_KINDS = ['block', 'failed', 'hop', 'mention', 'permission', 'review', 'toolask', 'viewask'];

/**
 * Whether a session needs the one looking. `me` is their person id: a need that names people (`needsFor`, #1742) is
 * theirs alone, and one that names no one is everyone’s. A reader with no viewer (the server, a check) passes none,
 * and sees every need. @param {any} se @param {string} [me]
 */
export const needsYouNow = (se, me) => !!se?.needs && NEEDS_KINDS.includes(se.needs.kind) && (!me || !se.needsFor?.length || se.needsFor.includes(me));

/**
 * Whether a failed agent waits for the person: its failure needs them, as Retry does. Out of quota, or waiting to try
 * again by itself, it needs no one, so once its quota is back nothing holds what waits for it (#442, #2221).
 * @param {any} se
 */
export const failedForYou = (se) => se?.state === 'failed' && se.needs?.kind === 'failed';

/**
 * The thread an agent’s ask is in: the one its need names, which it does only when the ask is away from the agent’s own
 * thread (#121; awayFrom, server/sessions.mjs), else the agent’s own, wherever its turn runs now. A turn another agent
 * woke it for in a topic thread keeps the need, and read as where that turn runs, the jump to a card in the room went
 * to the thread and found no card (#2100).
 * @param {any} state  @param {any} se
 */
export const whereNeeds = (state, se) => (se.needs?.threadId && state.threads[se.needs.threadId] ? se.needs.threadId : se.threadId);

/** The conversation a thread belongs to: itself, or the one its side or topic thread hangs off. */
export function conversationOf(state, threadId) {
  let t = state.threads[threadId];
  for (let hops = 0; t && (t.kind === 'side' || t.kind === 'topic') && state.threads[t.parentId] && hops < 8; hops++) t = state.threads[t.parentId];
  return t?.id ?? threadId;
}

/**
 * When an agent started waiting on you: when its ask was posted, which the session keeps beside its need
 * (server/session-write.mjs, needsAt), or for a need from before it did, the item’s time where the state holds it, or
 * failing that, its session’s last change.
 */
export function waitedSince(state, se) {
  if (se.needsAt && se.needsAt.itemId === se.needs?.itemId) return se.needsAt.at;
  const it = itemOf(state.items?.[whereNeeds(state, se)] ?? [], se.needs?.itemId);
  return it?.at ?? se.updatedAt ?? 0;
}

/**
 * The agents that need you, the one that has waited longest first. With `here` (a conversation’s id), that
 * conversation’s agents (its side and topic threads’ too) come first, then the rest.
 * @param {any} state  @param {any[]} sessions  @param {string|null} [here]  @param {string} [me]  the one looking
 */
export function needsOrder(state, sessions, here = null, me = undefined) {
  const at = new Map(sessions.map((se) => [se.id, waitedSince(state, se)]));
  const near = (se) => (here && conversationOf(state, whereNeeds(state, se)) === here ? 0 : 1);
  return sessions.filter((se) => needsYouNow(se, me)).sort((a, b) => near(a) - near(b) || (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0) || byCodeUnit(a.id, b.id));
}

/**
 * Two ids in code-unit order, the same in every runtime: `localeCompare` depends on the runtime’s locale, and the page
 * and the server’s room checks run needsOrder in different ones (#711). @param {string} a @param {string} b
 */
function byCodeUnit(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
