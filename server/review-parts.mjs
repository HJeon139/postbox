// The person’s long review send in parts (#2217): each part’s entry waits in its agents’ inboxes until the send’s last
// part, the person’s next send or dismissal there, or STALL_MS without a part, so no turn acts on half a review
// (designs/architecture/review-threads.md, “Pages”).

import { isEarlyPart } from '../shared/review-parts.mjs';

/** Whether an entry is the person’s answer on a review that’s a part before its send’s last. @param {any} e */
const isEarly = (e) => e.source === 'answer' && isEarlyPart(e.message?.event?.values);
/** Whether an entry ends a send whose last part never came: the person’s whole send there, or their dismissal; never a correction. @param {any} e */
const ends = (e) => e.source === 'answer' && ['submit', 'dismiss'].includes(e.message?.event?.action) && !isEarly(e);

/**
 * Whether an entry waits for the rest of a send: an early part with no later send or dismissal of the person’s on that
 * review, while the newest part there came less than a stall ago (STALL_MS), or the person’s correction there after
 * one, which is of words the agent hasn’t heard yet.
 * @param {{ id: string, itemId?: string, source: string, message?: any, at?: number }} e @param {any[]} waiting  its agent’s, in order
 * @param {{ now: number, stall: number }} clock
 */
export function waitsForParts(e, waiting, clock) {
  if (e.source !== 'answer') return false;
  const at = waiting.findIndex((x) => x.id === e.id);
  if (isEarly(e)) return !waiting.slice(at + 1).some((x) => x.itemId === e.itemId && ends(x)) && !stalled(e, waiting, clock);
  return e.message?.event?.action === 'correct' && waiting.slice(0, at).some((x) => x.itemId === e.itemId && isEarly(x) && waitsForParts(x, waiting, clock));
}

/** Whether no part of a send has come there for a stall: its parts go as they stand. @param {any} e @param {any[]} waiting @param {{ now: number, stall: number }} clock */
function stalled(e, waiting, { now, stall }) {
  const newest = Math.max(...waiting.filter((x) => x.itemId === e.itemId && isEarly(x)).map((x) => x.at ?? 0));
  return now - newest >= stall;
}

/**
 * What a turn is told of a send whose last part never came, so its parts went as they stand: which of how many it has,
 * and that the rest is the person’s still. Nothing for a send that came whole. @param {any[]} events  the turn’s, in order
 * @returns {string[]}
 */
export function partsNote(events) {
  const parts = events.map((e) => e?.values?.part).filter(Boolean);
  const last = parts.at(-1);
  if (!last || last.n === last.of) return [];
  const first = Math.min(...parts.filter((p) => p.send === last.send).map((p) => p.n));
  const which = first === last.n ? `part ${last.n}` : `parts ${first} to ${last.n}`;
  return [
    `[Postbox] This is ${which} of ${last.of} of the person’s send; the rest didn’t come. The rest stays in their draft; if it comes, it comes as a send of its own.`,
  ];
}
