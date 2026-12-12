// The foot of a review block (moved out of app/js/review.mjs, at its size ceiling): the person’s answer once they
// answered, or the review bar, with what’s open and what reviewers said, the verdict and Submit. Nothing goes below it: a
// block ends at its controls (designs/intent.md, “Dynamic UI”).

import { h, icon, timeOf } from './dom.mjs';
import { barText } from './review-bar-summary.mjs';
import { addComposing, saveEdit } from './review-draft.mjs';

/**
 * @param {any} item @param {any} b @param {any} d  the review’s local answer
 * @param {{ done: boolean, ctx: any, kit: any, threads: any[], rerender: () => HTMLElement }} env  threads: those the draft shows
 * @returns {HTMLElement}
 */
export function reviewFoot(item, b, d, { done, ctx, kit, threads, rerender }) {
  const { submit, errLine, outcomeLine } = kit;
  if (done) {
    return h('div.block-foot', h('span.answered-note', icon('check', 'i-sm'), `${item.answer.voice} · ${timeOf(item.answer.at)}`), outcomeLine(item));
  }
  const err = h('span');
  const setError = (m) => {
    d.error = m;
    err.replaceChildren(errLine(m) ?? '');
  };
  setError(d.error);
  return h(
    'div.block-foot.review-bar',
    h('span.small.dim.rv-said', barText(item, d, threads)),
    verdictChoice(d, rerender),
    h(
      'button.btn.send',
      {
        type: 'button',
        onclick: () => {
          // A comment open for editing goes as last typed, and one typed but not yet added goes too.
          saveEdit(d);
          addComposing(d, b.format === 'app');
          submit(
            item,
            ctx,
            'submit',
            // moved and gone are only for the person: the agent gets each comment where it is now.
            { verdict: d.verdict, comments: d.comments.map(({ moved: _m, gone: _g, ...c }) => c) },
            setError,
          );
        },
      },
      'Submit review',
    ),
    err,
  );
}

const VERDICTS = [
  ['comment', 'Comment'],
  ['approve', 'Approve'],
  ['request_changes', 'Request changes'],
];

/** The verdict the review is sent with, one of three. @param {any} d @param {() => HTMLElement} rerender */
function verdictChoice(d, rerender) {
  return h(
    'span.seg',
    { role: 'radiogroup', 'aria-label': 'Verdict' },
    VERDICTS.map(([v, l]) =>
      h(
        'button',
        {
          type: 'button',
          role: 'radio',
          'aria-checked': String(d.verdict === v),
          onclick: () => {
            d.verdict = v;
            rerender();
          },
        },
        l,
      ),
    ),
  );
}
