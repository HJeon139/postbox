// What must always hold of a review, whatever its room does (review-model.mjs), by name, and how a failure reads.

/** What must always hold, and what it protects. */
export const INVARIANTS = {
  'said once': 'a comment anyone said is on the review once: never lost, never doubled',
  'nobody’s words change': 'a thread holds only what someone said, never an old or rephrased reading of it',
  'no thread goes': 'no update takes a comment thread away, its author’s own included',
  'threads make no revision': 'an update of threads alone is never a revision',
  'twice is once': 'the same update sent twice changes nothing and asks no one the second time',
  'on its text': 'a thread on a line is on the words it was said of, or outdated',
  'their status stands': 'a status the person set stays until someone newer changes it, or the author has heard it',
  'a reply reopens': 'a reply in a resolved or outdated thread, by anyone, opens it',
  'nothing unread revised over': 'the author never revises over an answer of the person’s it hasn’t been given',
  'heard once': 'the author hears each send and each review: once, and at least once across a restart',
  'addressed is asked': 'an addressed thread’s starter was asked to re-review since the author’s last word on it, or is owed it',
  'no empty turn': 'no turn starts for a re-review with nothing in it for its reviewer, nor for an update that changed nothing',
  'goes quiet': 'once everyone stops, every turn ends and nothing waits',
  'their status heard': 'the author hears each status the person set, by its next turn',
};

/** One failure as it's read: what broke, what that protects, and how it came to it. @param {number} seed @param {{ broken: { name: string, what: string }[], story: string[] }} r */
export const told = (seed, { broken: [{ name, what }], story }) =>
  `seed ${seed} broke “${name}” (${/** @type {any} */ (INVARIANTS)[name]}): ${what}\n${story.slice(-Number(process.env.STORY ?? 18)).join('\n')}`;
