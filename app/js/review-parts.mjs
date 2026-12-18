// The person’s review send of more comments than one request takes (#2217, designs/review-cases.md, 9.6 to 9.8): parts
// of SEND_PART, in order, the verdict and what Approve settles on the last. Each part is one request, stored whole or not
// at all, and leaves the draft once it’s in; a part that fails stops the rest, which stay the draft. Its agents hear the
// send once, at the last part (server/review-parts.mjs). A send that stopped partway goes on as itself when the review is
// opened again, on the revision it answers (the owner, 17 December 2026); past 10 minutes the server has let its parts
// go, and what follows is a send of its own there.

import { SEND_PART } from '/shared/review-parts.mjs';

/** A send’s own id, which ties its parts together. */
const sendId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/**
 * Sends the review’s values, in parts when they’re more than one request takes. A send that stopped partway goes on as
 * the same send (d.unfinished), its parts numbered on from those that landed, which the draft no longer holds; the
 * draft keeps it, so a reload goes on with it too.
 * @param {any} d  the review’s draft, whose comments values has, in order @param {any} values
 * @param {(values: any, setError: (m: string | null) => void, only?: Set<any>) => Promise<any>} sendOne  one request’s send
 * @param {(m: string | null) => void} setError @param {number} revision  the one it answers
 */
export async function sendInParts(d, values, sendOne, setError, revision) {
  const going = d.unfinished?.revision === revision ? d.unfinished : null;
  if (values.comments.length <= SEND_PART && !going) return sendOne(values, setError);
  const left = Math.max(1, Math.ceil(values.comments.length / SEND_PART));
  // Numbered on from those that landed; one whose count no longer fits is a send of its own.
  const on = going && going.of - left >= 0 ? going : null;
  const { send, of } = on ?? { send: sendId(), of: left };
  d.unfinished = { send, of, verdict: values.verdict, revision };
  const drafted = [...d.comments];
  for (let k = 0; k < left; k++) {
    const n = of - left + 1 + k;
    const [from, to] = [k * SEND_PART, (k + 1) * SEND_PART];
    const last = n === of;
    let failed = false;
    const part = {
      ...values,
      verdict: last ? values.verdict : 'comment',
      comments: values.comments.slice(from, to),
      settles: last ? values.settles : [],
      part: { send, n, of },
    };
    await sendOne(
      part,
      (m) => {
        failed ||= Boolean(m);
        setError(m);
      },
      new Set(drafted.slice(from, to)),
    );
    if (failed) return;
  }
  d.unfinished = null;
}

/**
 * Whether the review was opened again with a send of the person’s that stopped partway, which goes on now by itself; on
 * a revision since, it can’t, and the rest is the draft as it is. @param {any} d @param {number} revision
 */
export function resumes(d, revision) {
  if (!d.resume) return false;
  d.resume = false;
  if (d.unfinished?.revision !== revision) d.unfinished = null;
  return Boolean(d.unfinished && d.comments.length);
}
