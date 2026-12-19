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
 * @param {(values: any, setError: (m: string | null, fields?: any, code?: string) => void, only?: Set<any>) => Promise<any>} sendOne  one request’s send
 * @param {(m: string | null) => void} setError @param {number} revision  the one it answers
 */
export async function sendInParts(d, values, sendOne, setError, revision) {
  const going = underWay(d)?.revision === revision ? d.unfinished : null;
  if (!going) return values.comments.length <= SEND_PART ? sendOne(values, setError) : sendParts(d, values, [...d.comments], null, sendOne, setError, revision);
  // The send under way goes on, numbered from its parts that landed: with the comments written since, while its parts
  // left hold them, so it wakes its agents once; past that, with its own alone, and those written since go after it as
  // a send of their own, with the verdict, which counts once, with the last (#2217).
  const drafted = [...d.comments];
  const room = (going.of - going.next + 1) * SEND_PART;
  const ours = drafted.map((c) => values.comments.length <= room || c.inSend === going.send);
  const of = (/** @type {boolean} */ mine) => values.comments.filter((/** @type {any} */ _c, /** @type {number} */ i) => ours[i] === mine);
  const since = of(false);
  const rest = { ...values, comments: of(true), ...(since.length ? { verdict: 'comment', settles: [] } : {}) };
  const these = drafted.filter((_c, i) => ours[i]);
  const went = await sendParts(d, rest, these, going, sendOne, setError, revision);
  if (went === 'other') return sendAnew(d, values, drafted, sendOne, setError, revision);
  if (!went) return;
  if (since.length) await sendInParts(d, { ...values, comments: since }, sendOne, setError, revision);
}

/**
 * What’s left of a draft whose send went on with a part the server has with other comments, as when one landed but its
 * answer was lost, and its comments changed since: sent as a new send, so it ends, whatever that part held (#2217).
 * @param {any} d @param {any} values @param {any[]} drafted  the draft’s comments, as values.comments has them
 * @param {(values: any, setError: (m: string | null, fields?: any, code?: string) => void, only?: Set<any>) => Promise<any>} sendOne
 * @param {(m: string | null) => void} setError @param {number} revision
 */
function sendAnew(d, values, drafted, sendOne, setError, revision) {
  d.unfinished = null;
  const still = new Set(d.comments);
  const left = values.comments.filter((/** @type {any} */ _c, /** @type {number} */ i) => still.has(drafted[i]));
  return sendInParts(d, { ...values, comments: left }, sendOne, setError, revision);
}

/**
 * Sends comments as parts of one send: a new one, or the send under way, whose parts number on from those that landed
 * (its next). Whether every part went, or 'other' when the server has a part by its number with other comments.
 * @param {any} d @param {any} values @param {any[]} drafted  the draft’s comments it sends, as values.comments has them
 * @param {{ send: string, of: number, next: number } | null} going
 * @param {(values: any, setError: (m: string | null, fields?: any, code?: string) => void, only?: Set<any>) => Promise<any>} sendOne
 * @param {(m: string | null) => void} setError @param {number} revision
 */
async function sendParts(d, values, drafted, going, sendOne, setError, revision) {
  const count = Math.max(1, Math.ceil(values.comments.length / SEND_PART));
  // The send under way has the parts from its next to its last for what’s left of it, which never grows.
  const on = going && going.of - going.next + 1 >= count ? going : null;
  const { send, of } = on ?? { send: sendId(), of: count };
  const first = of - count + 1;
  d.unfinished = { send, of, next: first, verdict: values.verdict, revision };
  // Each comment knows the send it goes in, kept with the draft, so a reload knows whether any of it is left.
  for (const c of drafted) c.inSend = send;
  for (let k = 0; k < count; k++) {
    const n = first + k;
    const [from, to] = [k * SEND_PART, (k + 1) * SEND_PART];
    const last = n === of;
    let failed = false;
    let other = false;
    const part = {
      ...values,
      verdict: last ? values.verdict : 'comment',
      comments: values.comments.slice(from, to),
      settles: last ? values.settles : [],
      part: { send, n, of },
    };
    await sendOne(
      part,
      (m, _fields, code) => {
        // Refused as a part the server has with other comments: what’s left goes anew, with nothing to show (#2217).
        if (code === 'part-other') other = true;
        else {
          failed ||= Boolean(m);
          setError(m);
        }
      },
      new Set(drafted.slice(from, to)),
    );
    if (other) return 'other';
    if (failed) return false;
    d.unfinished.next = n + 1;
  }
  d.unfinished = null;
  return true;
}

/**
 * Whether the review was opened again with a send of the person’s that stopped partway, which goes on now by itself; on
 * a revision since, it can’t, and the rest is the draft as it is. @param {any} d @param {number} revision
 */
export function resumes(d, revision) {
  if (!d.resume) return false;
  d.resume = false;
  if (underWay(d)?.revision !== revision) d.unfinished = null;
  return Boolean(d.unfinished);
}

/**
 * The send under way, if the draft still holds any of its comments; one all of whose parts landed, though the page
 * didn’t learn it, is over, and goes. @param {any} d @returns {{ send: string, of: number, verdict: string, revision: number } | null}
 */
function underWay(d) {
  if (d.unfinished && !d.comments.some((/** @type {any} */ c) => c.inSend === d.unfinished.send)) d.unfinished = null;
  return d.unfinished ?? null;
}

/**
 * The verdict a send goes with: the one the person chose now when they press Submit, and the one the send began with
 * when it goes on by itself. @param {any} d @param {boolean} resumed
 */
export const verdictOf = (d, resumed) => (resumed ? (d.unfinished?.verdict ?? d.verdict) : d.verdict);
