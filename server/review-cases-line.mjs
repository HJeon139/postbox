// An agent asked to check a change is told what a check is, in its own turn (#2899; designs/architecture/child-sessions.md,
// “What a reviewer is told itself”). The guide tells the author what to ask of a reviewer, and a reviewer does what the
// author’s message asks, so a rule the author leaves out never reaches it. The ask’s own entry carries the line, as a
// reply carries the one about a fix (review-fix-line.mjs). No model is asked, no turn is added, and the person sees nothing.

/**
 * The mark for an ask one agent makes of another, as its entry is sent: the newest commit in the conversation’s Work
 * that the asked agent didn’t make. An entry in its inbox that already names it gets no second line, so there is one
 * line for each commit. Postbox can’t tell a review from another ask, so the line says “if”. An answer to an ask isn’t
 * one, and its sender leaves the mark out (side-threads.mjs).
 * @param {any} rt @param {string} threadId  where the ask is @param {any} asked  the asked agent’s session
 * @returns {{ casesFor?: string }}
 */
export function casesAsked(rt, threadId, asked) {
  const commit = rt.ledger.workQuery(rt.threads.conversationToWrite(threadId)).newestCommit((/** @type {any} */ e) => !e.left && e.sessionId !== asked.id);
  if (!commit || rt.delivery.inbox(asked.id).some((/** @type {any} */ e) => e.casesFor === commit.id)) return {};
  return { casesFor: commit.id };
}

/** The line the asked agent’s turn reads under the ask. @param {{ from?: string, casesFor?: string }} e  the ask’s entry */
export const casesLine = (e) =>
  e.casesFor
    ? '\n[Postbox] If this asks you to check a change, reading it isn’t enough: run the cases it could break, on the base and on the change. Take every recorded input the repository has for it, each condition it adds both met and not met, and the ordinary use around it. Read the text it produces, and check what it says of another program against that program’s own output. In your answer, list each case with both results, then the cases you didn’t run. Approve only what you ran.'
    : '';
