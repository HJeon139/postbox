// The person’s review send of more comments than one request takes (#2217, designs/review-cases.md, 9.6 to 9.8): parts
// of SEND_PART, in order, the verdict and what Approve settles on the last. Each part is one request, stored whole or not
// at all, and leaves the draft once it’s in; a part that fails stops the rest, which stay the draft to send again. Its
// agents hear the send once, at the last part (server/review-parts.mjs).

import { SEND_PART } from '/shared/review-parts.mjs';

/** A send’s own id, which ties its parts together. */
const sendId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/**
 * Sends the review’s values, in parts when they’re more than one request takes.
 * @param {any} d  the review’s draft, whose comments values has, in order @param {any} values
 * @param {(values: any, setError: (m: string | null) => void, only?: Set<any>) => Promise<any>} sendOne  one request’s send
 * @param {(m: string | null) => void} setError
 */
export async function sendInParts(d, values, sendOne, setError) {
  if (values.comments.length <= SEND_PART) return sendOne(values, setError);
  const drafted = [...d.comments];
  const send = sendId();
  const of = Math.ceil(values.comments.length / SEND_PART);
  for (let n = 1; n <= of; n++) {
    const [from, to] = [(n - 1) * SEND_PART, n * SEND_PART];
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
}
