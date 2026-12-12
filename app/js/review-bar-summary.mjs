// The review bar’s summary of a review’s threads and reviewers: how many are resolved or outdated, and who else reviewed
// it, with what verdict. Moved out of app/js/review-threads.mjs, which had reached its length limit.

import { hasLeft } from '/shared/review-comments.mjs';
import { h, plural } from './dom.mjs';
import { revisionOf } from './review-view.mjs';

/**
 * The review bar’s count of a review’s threads: “3 of 5 resolved”, or with some outdated (#2213), whose text went in a
 * revision so they’re on no line of the draft, “3 resolved, 2 outdated, of 5”. @param {any[]} threads
 */
export function threadsCount(threads) {
  // Each thread counts once, so the counts add up to the whole: one resolved as its text went is outdated, and one a
  // reply reopened since is open or addressed, as its tag says (#2216).
  const outdated = threads.filter(hasLeft).length;
  const resolved = threads.filter((t) => t.status === 'resolved' && !t.outdated).length;
  // Addressed: resolved by the review’s agent, for its starter to settle (#2216).
  const addressed = threads.filter((t) => t.status === 'addressed').length;
  const also = addressed ? `${addressed} addressed, ` : '';
  return outdated
    ? `${resolved} resolved, ${also}${outdated} outdated, of ${threads.length}`
    : `${resolved} of ${threads.length} resolved${addressed ? `, ${addressed} addressed` : ''}`;
}

const VERDICTS = { comment: 'Comment', approve: 'Approve', request_changes: 'Request changes' };
/** A verdict’s label, by an own key only: a name every object inherits shows as given. */
const verdictLabel = (v) => (Object.hasOwn(VERDICTS, v) ? VERDICTS[v] : v);
/**
 * Who else reviewed the draft (#133), for its review bar: “2 comments from @critic (Request changes)”. Their comments
 * are threads on it; their verdict doesn’t answer it. @param {any} item @param {any} b
 */
export function reviewersOf(item, b) {
  /** @type {Map<string, { n: number, verdict?: string, revision: number }>} */
  const by = new Map();
  for (const r of item.reviews ?? []) {
    // The person’s own review (#1143) is their answer, not a reviewer’s.
    if (r.person) continue;
    const was = by.get(r.handle);
    by.set(r.handle, { n: (was?.n ?? 0) + r.threads.length, verdict: r.verdict ?? was?.verdict, revision: r.revision });
  }
  const said = [...by].map(([handle, r]) => {
    // A verdict on an earlier revision is stale until its reviewer re-reviews (#2216).
    const on = r.revision !== revisionOf(item, b) ? `, on revision ${r.revision}, stale` : '';
    // An approval can have no comments, and then only its verdict is news.
    return `${r.n ? `${plural(r.n, 'comment')} from ` : ''}${handle}${r.verdict ? ` (${verdictLabel(r.verdict)})` : ''}${on}`;
  });
  return said.length ? h('span.rv-reviewers', ' · ', said.join(' · ')) : null;
}
