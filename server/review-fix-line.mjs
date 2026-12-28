// A fix made on a reviewer’s answer gets that reviewer’s look (#2869; designs/architecture/child-sessions.md, “A fix
// made on the reviewer’s answer”). The private note (review-note.mjs) never looks at a reply that goes back to an agent,
// so the reply going back to the reviewer, which starts its turn anyway, carries one line about the commit on its own
// entry, and no turn takes one without the other. No model is asked, no turn is added, and nothing reaches the person.

/**
 * Whether the author’s turn took `handle`’s answer to an ask for the person (`answersAsk`, asked-report.mjs).
 * @param {any} rt @param {any} turn @param {any} se  the author @param {string} handle  without @
 */
export function tookAnswer(rt, turn, se, handle) {
  const to = handle.toLowerCase();
  return rt.delivery.inbox(se.id).some((/** @type {any} */ e) => e.takenBy === turn.id && e.answersAsk && e.from?.toLowerCase() === to);
}

/**
 * The commit the line names, or null: the last Work recorded for the turn, or the one Postbox committed at its end. A
 * commit Work marked left behind, or found beside other commands (`overlap`), may not be this turn’s fix, so it gets
 * none, and so does one an entry in the reviewer’s inbox already names: one line for each commit.
 * @param {any} rt @param {any} turn  the author’s @param {any} reviewer  its session @returns {string | null}
 */
export function fixCommit(rt, turn, reviewer) {
  const w = turn.work;
  const commit = turn.autoCommit ?? (w?.commits?.length ? rt.ledger.entry(w.convId, w.commits.at(-1)) : null);
  if (!commit?.sha || commit.left || commit.overlap) return null;
  if (rt.delivery.inbox(reviewer.id).some((/** @type {any} */ e) => e.fixCommit === commit.sha)) return null;
  return commit.sha;
}

/**
 * The reply went into the reviewer’s inbox without waking it. No turn takes it until Work has recorded the author’s turn,
 * since a commit no output names is found by git reads after the turn ends; then its entry gets the last commit, if
 * there is one, and the reviewer is woken once. @param {any} rt @param {any} turn  the author’s @param {string} handle
 * @param {string} itemId  the reply
 */
export async function carryLine(rt, turn, handle, itemId) {
  const conv = rt.threads.conversationToWrite(turn.threadId);
  const reviewer = rt.sessions.pendingIn(conv).find((/** @type {any} */ x) => x.handle === handle && !x.retiredFork);
  if (!reviewer) return;
  const entry = rt.delivery.waiting(reviewer.id).findLast((/** @type {any} */ e) => e.itemId === itemId && e.bounce);
  if (entry) rt.delivery.readingFix.add(entry.id);
  try {
    await Promise.allSettled(turn.work?.pending ?? []);
    const waiting = entry && rt.delivery.waiting(reviewer.id).find((/** @type {any} */ e) => e.id === entry.id);
    const sha = waiting && fixCommit(rt, turn, reviewer);
    if (sha) rt.delivery.patch(waiting, { fixCommit: sha });
  } catch {
    if (!rt.closing) console.error('Postbox couldn’t add the line about a fix to a reply going back.');
  } finally {
    if (entry) rt.delivery.readingFix.delete(entry.id);
    wakeReviewer(rt, reviewer.id);
  }
}

/** Wakes the reviewer once the line is settled. Run from a call no one awaits, so a throw is logged, not left unhandled. @param {any} rt @param {string} id */
function wakeReviewer(rt, id) {
  try {
    rt.delivery.wake(id);
  } catch {
    if (!rt.closing) console.error('Postbox couldn’t start the reviewer’s turn for a reply going back.');
  }
}

/**
 * The line the reviewer’s turn reads under the reply that carries it. It names the author without @, since a copy of
 * the line would wake the author. @param {{ from?: string, fixCommit?: string }} e  the reply’s entry
 */
export const fixLine = (e) =>
  e.fixCommit
    ? `\n[Postbox] ${e.from} committed ${e.fixCommit} after your answer. If you checked this work and haven’t checked that commit, read what changed, rerun your cases on it and answer. Otherwise react to ${e.from}’s reply with end: true.`
    : '';
