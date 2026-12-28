// A fix made on a reviewer’s answer gets that reviewer’s look (#2869; designs/architecture/child-sessions.md, “A private
// reminder after a commit”). The private note (review-note.mjs) never looks at a reply that goes back to an agent, so
// the reviewer’s own turn, which that reply starts anyway, carries one line about the commit. No model is asked, no
// turn is added, and nothing reaches the person.

/**
 * The line a reply going back to `handle` carries, or null: the turn took that agent’s answer to an ask for the person
 * (`answersAsk`, asked-report.mjs) and made a commit Work kept on the branch, read as the turn ends. A commit Work
 * marked left behind, or found beside other commands (`overlap`), may not be this turn’s fix, so it gets none.
 * @param {any} rt @param {any} turn @param {any} se  the author @param {string} handle  the reviewer, without @
 * @returns {{ text: string, retryId: string } | null}
 */
export function fixLine(rt, turn, se, handle) {
  const to = handle.toLowerCase();
  const took = rt.delivery.inbox(se.id).filter((/** @type {any} */ e) => e.takenBy === turn.id);
  if (!took.some((/** @type {any} */ e) => e.answersAsk && e.from?.toLowerCase() === to)) return null;
  const w = turn.work;
  const commit = turn.autoCommit ?? (w?.commits?.length ? rt.ledger.entry(w.convId, w.commits.at(-1)) : null);
  if (!commit?.sha || commit.left || commit.overlap) return null;
  const text = `${se.handle} committed ${commit.sha} after your answer. If you checked this work and haven’t checked that commit, read what changed, rerun your cases on it and answer. Otherwise react to its reply with end: true.`;
  return { text, retryId: `review-fix:${commit.sha}` };
}

/**
 * The line goes into the reviewer’s inbox beside the reply that went back without waking it, then the reviewer is woken,
 * so the turn that takes the reply takes the line with it. Its retry ID keeps a second line about the same commit out.
 * @param {any} rt @param {any} turn  the author’s @param {string} handle @param {{ text: string, retryId: string }} line
 */
export function sendLine(rt, turn, handle, line) {
  const conv = rt.threads.conversationToWrite(turn.threadId);
  const reviewer = rt.sessions.pendingIn(conv).find((/** @type {any} */ x) => x.handle === handle && !x.retiredFork);
  if (!reviewer) return;
  rt.delivery.send({ sessionId: reviewer.id, threadId: turn.threadId, source: 'notice', text: line.text, retryId: line.retryId }, { wake: false });
  rt.delivery.wake(reviewer.id);
}
