// The foot of a review block (moved out of app/js/review.mjs, at its size ceiling): the person’s answer once they
// answered, and, until they dismiss the review, the review bar: what waits on them
// (review-waiting.mjs), what was said of the draft, the verdict and Submit. After a verdict the bar stays, for more
// comments and a new verdict (#2215). Nothing goes below it: a block ends at its controls (designs/intent.md, “Dynamic UI”).

import { reviewState } from '/shared/review-states.mjs';
import { arrowKeys } from './choice-keys.mjs';
import { h, icon, timeOf } from './dom.mjs';
import { barText } from './review-bar-summary.mjs';
import { addComposing, saveEdit } from './review-draft.mjs';
import { settles, submitOff, verdictOff, watchDraft } from './review-offers.mjs';
import { resumes, sendInParts, verdictOf } from './review-parts.mjs';
import { waitingButton } from './review-waiting.mjs';

/**
 * @param {any} item @param {any} b  the draft @param {any} d  the review’s local answer
 * @param {{ done: boolean, past: boolean, over: boolean, ctx: any, kit: any, threads: any[], rerender: () => HTMLElement }} env
 *   past: an older revision is on screen, which keeps only the way back to what waits; over: the review takes nothing
 *   more; threads: those the draft shows
 * @returns {HTMLElement | null}
 */
export function reviewFoot(item, b, d, { done, past, over, ctx, kit, threads, rerender }) {
  const waiting = over ? null : waitingButton(item, b, threads, ctx);
  if (past) return waiting && h('div.block-foot.review-bar.rv-older', waiting);
  const { submit, errLine, outcomeLine } = kit;
  const answered = item.answer ? h('span.answered-note', icon('check', 'i-sm'), `${item.answer.voice} · ${timeOf(item.answer.at)}`) : null;
  // Closed, it’s the answer alone, if there was one; else a block that was dismissed says so in its place (block-close.mjs).
  const bar = done ? h('div.block-foot', answered) : reviewBar(item, b, d, { ctx, submit, errLine, rerender, threads, answered, waiting });
  // An accepted review takes an outcome with no answer of the person’s: agents alone may have approved it (#2221).
  const outcome = item.answer || reviewState(item) === 'accepted' ? outcomeLine({ ...item, answered: true }) : null;
  if (outcome) bar.prepend(outcome);
  return bar;
}

/**
 * The bar the person sends their review from. @param {any} item @param {any} b @param {any} d
 * @param {{ ctx: any, submit: any, errLine: any, threads: any[], answered: HTMLElement | null, waiting: HTMLElement | null, rerender: () => HTMLElement }} env
 */
function reviewBar(item, b, d, { ctx, submit, errLine, threads, answered, waiting, rerender }) {
  const err = h('span');
  const setError = (m) => {
    d.error = m;
    d.refresh();
  };
  /** @param {boolean} [resumed]  the send under way goes on by itself, as the review was opened again */
  const go = (resumed = false) => {
    if (submitOff(item, d)) return;
    // One send at a time: a second press before the first lands would send its comments twice (#2003, #2215).
    d.sending = true;
    // A comment open for editing goes as last typed, and one typed but not yet added goes too.
    saveEdit(d);
    addComposing(d, b.format === 'app');
    // The verdict chosen now; a send that goes on by itself, the one it began with.
    d.sentAs = verdictOf(d, resumed);
    d.verdict = 'comment';
    d.refresh();
    // moved, gone and the send it’s in are only the page’s: the agent gets each comment where it is now.
    const values = { verdict: d.sentAs, comments: d.comments.map(({ moved: _m, gone: _g, inSend: _s, ...c }) => c), settles: settles(item, threads) };
    const one = (/** @type {any} */ part, /** @type {any} */ said, /** @type {Set<any> | undefined} */ only) => submit(item, ctx, 'submit', part, said, only);
    void sendInParts(d, values, one, setError, item.revision ?? 1).finally(() => {
      d.sending = false;
      d.sentAs = null;
      d.refresh();
    });
  };
  const send = h('button.btn.send', { type: 'button', onclick: () => go() }, 'Submit review');
  // Opened again with a send that stopped partway: it goes on by itself (the owner, 17 December 2026).
  if (!d.sending && resumes(d, item.revision ?? 1)) queueMicrotask(() => go(true));
  const verdicts = verdictChoice(item, d, rerender);
  const note = h('span.rv-also');
  watchDraft({ submit: send, verdicts, err, note }, item, d, { threads, errLine });
  const said = h('span.small.dim.rv-said', note, barText(item, d, threads), answered);
  return h('div.block-foot.review-bar', waiting, said, verdicts, send, err);
}

const VERDICTS = [
  ['comment', 'Comment'],
  ['approve', 'Approve'],
  ['request_changes', 'Request changes'],
];

/**
 * The verdict the review is sent with, one of three: which is chosen, and the one that stands dimmed, are watchDraft’s.
 * The arrow keys go between them, as in any radio group, and choose none. @param {any} item @param {any} d @param {() => HTMLElement} rerender
 */
function verdictChoice(item, d, rerender) {
  const radios = VERDICTS.map(([v, l]) => {
    const choose = () => {
      if (verdictOff(item, v)) return;
      d.verdict = v;
      d.sentAs = null;
      rerender();
    };
    return h('button', { type: 'button', role: 'radio', 'data-verdict': v, onclick: choose }, l);
  });
  const group = h('span.seg', { role: 'radiogroup', 'aria-label': 'Verdict' }, radios);
  arrowKeys(group, '[role="radio"]');
  return group;
}
