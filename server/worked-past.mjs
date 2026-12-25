// When an agent has worked past a failed turn: the one rule its turn’s end, every reading of its need and the stand-in
// share (designs/architecture/services.md, “Agent state”; #2646). Working again lets the agent take its teammates’
// messages, but ends the failure only when its turn carried no one’s message, since no later turn was given that one.

/** The sources of entries no one waits on an answer to: the agent’s own scheduled wake but for GitHub’s news, and Postbox’s notices riding it. */
const OWN = new Set(['scheduled', 'notice']);

/**
 * Whether a failed turn was the agent’s own wake and carried no one’s message: it took its scheduled wake and notices
 * alone, or, run with no entries, a wake’s message. Kept on its failed reply as `ownWake` when it fails. One with the
 * person’s message, a teammate’s, a task, an app’s check or GitHub’s news (`news`, checks-wake.mjs) in it isn’t, and a reply
 * from before this was kept isn’t either.
 * turn-marks.mjs reads who asked for a turn for other ends: wokeOf for its sender line, personAsked for the person.
 * @param {any} turn @param {{ source: string, message?: any }[]} took  the entries the turn took
 */
export function ownWake(turn, took) {
  if (took.length) return took.some((e) => e.source === 'scheduled') && took.every((e) => OWN.has(e.source) && !e.message?.news);
  const m = turn.asked?.message;
  return m?.kind === 'wake' && !m.news;
}

/**
 * Whether the agent has worked since a failed reply: a turn of its own ended well after it (`workedAt`, set only by a good
 * end, turn-needs.mjs). A turn the person stopped, one a restart cut off, one whose message its process never took
 * (live-admit.mjs, notTaken), one still running and one that failed too set nothing, so the failure stands. A good end
 * in the reply’s own millisecond can’t be told to come after it, so it doesn’t. @param {any} se @param {any} it  the
 * failed reply
 */
export const workedPast = (se, it) => (se.workedAt ?? 0) > (it.at ?? 0);

/**
 * What a failed reply is to its agent now: `failed` while it hasn’t worked since; `owed` once it has, while the reply’s
 * turn carried someone’s message that no later turn was given, so it stays the person’s to Retry and the agent waits on
 * them rather than failing; and null once it has worked past its own wake’s failure, which needs no one.
 * @param {any} se @param {any} it  the failed reply @returns {'failed' | 'owed' | null}
 */
export function failedNow(se, it) {
  if (!workedPast(se, it)) return 'failed';
  return it.ownWake ? null : 'owed';
}
