// What a review’s controls offer now, and why not when they don’t (#2217, designs/review-experience.md, “What a review
// offers”): a control works only when its press would change something. One that wouldn’t is dimmed and says why, as the
// settings’ bars do (manage-list.mjs), and stays in the tab order.

import { PERSON } from '/shared/review-comments.mjs';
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

/**
 * Keeps Submit and the verdicts as the draft changes without the block drawn again: as the person types (commentBox), and
 * as a send goes, lands or is refused, with why. All from the draft, so the verdict shown as chosen is the one Submit
 * would send. The draft calls the newest bar’s, and outlives the page it’s on, so it holds them weakly (#856).
 * @param {{ submit: HTMLElement, verdicts: HTMLElement, err: HTMLElement }} bar  verdicts: the radio group; err: where a
 *   refusal goes @param {any} item @param {any} d @param {(message: string | null) => Node | null} errLine  draws one
 */
export function watchDraft(bar, item, d, errLine) {
  const refs = [bar.submit, bar.verdicts, bar.err].map((el) => new WeakRef(el));
  d.refresh = () => {
    // The verdict that stands can’t be chosen: another tab, or an answer that came late, may have sent it since.
    if (verdictOff(item, d.verdict)) d.verdict = 'comment';
    const [submit, group, err] = refs.map((ref) => ref.deref());
    if (submit) dim(submit, submitOff(item, d));
    for (const radio of /** @type {HTMLElement[]} */ ([...(group?.children ?? [])])) {
      const verdict = radio.dataset.verdict ?? '';
      radio.setAttribute('aria-checked', String(d.verdict === verdict));
      dim(radio, verdictOff(item, verdict));
    }
    // Only as it changes: it’s an alert, which would be read out again with each key.
    if (err && err.textContent !== (d.error ?? '')) err.replaceChildren(errLine(d.error) ?? '');
  };
  d.refresh();
}
