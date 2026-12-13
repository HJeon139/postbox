// What a review’s controls offer now, and why not when they don’t (#2217, designs/review-experience.md, “What a review
// offers”): a control works only when its press would change something. One that wouldn’t is dimmed and says why, as the
// settings’ bars do (manage-list.mjs), and stays in the tab order.

import { ADDRESSED, PERSON } from '/shared/review-comments.mjs';
import { sendOf, standing } from '/shared/review-states.mjs';
import { dim } from './dom.mjs';
import { verdictDid } from './review-receipt.mjs';

/** “You approved revision 3”: the person’s verdict that stands, or empty. @param {any} item  the review’s item */
export function stands(item) {
  const verdict = standing(item, PERSON);
  return verdict ? `You ${verdictDid(verdict)} revision ${item.revision ?? 1}` : '';
}

/** Why the person can’t choose a verdict: it stands already. @param {any} item @param {string} verdict */
export const verdictOff = (item, verdict) => (standing(item, PERSON) === verdict ? stands(item) : '');

/** Why Submit would do nothing now, by the words typed and the verdict chosen. @param {any} item @param {any} d  the person’s draft */
export function submitOff(item, d) {
  if (d.sending) return 'Your review is on its way';
  const says = d.comments.length > 0 || (d.composing !== null && Boolean(d.composingText?.trim()));
  const { nothing } = sendOf(standing(item, PERSON), { verdict: d.verdict, says });
  if (nothing === 'stands') return stands(item);
  if (nothing) return d.verdict === 'request_changes' ? 'Add a comment that says what to change first' : 'Add a comment first';
  return '';
}

/** Whether the person started a thread. @param {any} t */
export const isMine = (t) => t.comments[0]?.author === PERSON;
/** The person’s comments the review’s agent addressed, which only they settle. @param {any[]} threads */
export const mineAddressed = (threads) => threads.filter((t) => t.status === ADDRESSED && isMine(t));

/**
 * What Approve settles besides, said before it’s sent: the person’s addressed comments, but for any they reply in as they
 * approve (server/review-person.mjs, settledByApproval). Nothing with another verdict.
 * @param {any} d  the review’s local answer @param {any[]} threads
 */
function approvalSays(d, threads) {
  const replied = new Set(d.comments.map((/** @type {any} */ c) => c.threadId));
  if (d.composingText?.trim()) replied.add(d.composing?.threadId);
  const n = d.verdict === 'approve' ? mineAddressed(threads).filter((t) => !replied.has(t.id)).length : 0;
  if (!n) return '';
  return n === 1 ? 'Approve also resolves your addressed comment' : `Approve also resolves your ${n} addressed comments`;
}

/**
 * Keeps the controls as the draft changes without the block drawn again: as the person types (commentBox), and as a send
 * goes, lands or is refused, with why. All from the draft, so the verdict shown as chosen is the one Submit would send.
 * The draft calls the newest bar’s, and outlives the page it’s on, so it holds them weakly (#856).
 * @param {{ submit: HTMLElement, verdicts: HTMLElement, err: HTMLElement, note: HTMLElement }} bar  verdicts: the radio
 *   group; err: where a refusal goes; note: what Approve resolves besides @param {any} item @param {any} d
 * @param {{ threads: any[], errLine: (message: string | null) => Node | null }} env  threads: those the draft shows
 */
export function watchDraft({ submit, verdicts, err, note }, item, d, env) {
  const refs = [submit, verdicts, err, note].map((el) => new WeakRef(el));
  d.refresh = refreshed(refs, item, d, env);
  d.refresh();
}

/** What draws them, holding none of them (watchDraft). @param {WeakRef<HTMLElement>[]} refs @param {any} item @param {any} d @param {any} env */
const refreshed =
  (refs, item, d, { threads, errLine }) =>
  () => {
    // The verdict that stands can’t be chosen: another tab, or an answer that came late, may have sent it since.
    if (verdictOff(item, d.verdict)) d.verdict = 'comment';
    const [submit, verdicts, err, note] = refs.map((ref) => ref.deref());
    if (submit) dim(submit, submitOff(item, d));
    for (const radio of /** @type {HTMLElement[]} */ ([...(verdicts?.children ?? [])])) {
      const verdict = radio.dataset.verdict ?? '';
      radio.setAttribute('aria-checked', String(d.verdict === verdict));
      dim(radio, verdictOff(item, verdict));
    }
    // Only as it changes: it’s an alert, which would be read out again with each key.
    if (err && err.textContent !== (d.error ?? '')) err.replaceChildren(errLine(d.error) ?? '');
    if (note) note.textContent = approvalSays(d, threads);
  };
