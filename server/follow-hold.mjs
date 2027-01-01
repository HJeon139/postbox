// What a follow (pr-follow.mjs) found that can wait for its agent’s next turn rather than start one (#2900): most
// reviews and checks after a pull request is ready ask nothing of its agent. What’s held, and why, in
// designs/architecture/background-processes.md, “A pull request stays watched”.

import { asksNothing } from './follow-review.mjs';

/**
 * Whether the checks passed again on work the agent already heard pass and the team reviewed: on that commit, or on a
 * merge of another branch into it. Who pushed the merge isn’t asked: agents and the person may share one account.
 * @param {{ passed?: string }} pr @param {{ checks: { bucket: string }[] | null, head?: { oid: string, base?: string }, reviewed?: string[] }} got
 */
function passedAgain({ passed }, { checks, head, reviewed }) {
  if (!passed || !head || !checks?.length || checks.some((c) => c.bucket === 'fail' || c.bucket === 'cancel')) return false;
  return (head.oid === passed || head.base === passed) && Boolean(reviewed?.includes(passed));
}

/**
 * Whether all a follow’s read found can wait. @param {any} rt @param {any} sc  the follow @param {any} got  the read
 * @param {{ ended: boolean, news: any[] }} found  whether its checks ending is news, and the reviews and labels that are
 */
export async function canWait(rt, sc, got, { ended, news }) {
  if (ended && !passedAgain(sc.checks, got)) return false;
  return !news.length || asksNothing(rt, sc, news);
}
