// The foot of a review block (moved out of app/js/review.mjs, at its size ceiling): the person’s answer once they
// answered, and, until they dismiss the review, the review bar, with the threads’ count, the reviewers, the verdict and
// Submit. After a verdict the bar stays, for more comments and a new verdict (#2215).

import { h, icon, plural, timeOf } from './dom.mjs';
import { reviewersOf, threadsCount } from './review-bar-summary.mjs';
import { addComposing, saveEdit } from './review-draft.mjs';

/**
 * @param {any} item @param {any} b @param {any} d  the review’s local answer
 * @param {{ done: boolean, ctx: any, kit: any, rerender: () => HTMLElement }} env
 * @returns {HTMLElement[]}
 */
export function reviewFoot(item, b, d, { done, ctx, kit, rerender }) {
  const { submit, errLine, outcomeLine } = kit;
  const answered = item.answer
    ? h('div.block-foot', h('span.answered-note', icon('check', 'i-sm'), `${item.answer.voice} · ${timeOf(item.answer.at)}`), outcomeLine(item))
    : null;
  if (done) return answered ? [answered] : [];
  return [answered, reviewBar(item, b, d, { ctx, submit, errLine, rerender })].filter((x) => x !== null);
}

/**
 * The bar the person sends their review from. @param {any} item @param {any} b @param {any} d
 * @param {{ ctx: any, submit: any, errLine: any, rerender: () => HTMLElement }} env
 */
function reviewBar(item, b, d, { ctx, submit, errLine, rerender }) {
  const err = h('span');
  const setError = (m) => {
    d.error = m;
    err.replaceChildren(errLine(m) ?? '');
  };
  setError(d.error);
  return h(
    'div.block-foot.review-bar',
    h(
      'span.small',
      b.threads?.length ? h('b', threadsCount(b.threads)) : null,
      b.threads?.length && d.comments.length ? ' · ' : '',
      d.comments.length ? h('b', plural(d.comments.length, 'draft comment')) : b.threads?.length ? '' : h('span.dim', 'No comments yet'),
      reviewersOf(item, b),
    ),
    h('span.grow'),
    verdictChoice(d, rerender),
    h(
      'button.btn.send',
      {
        type: 'button',
        onclick: () => {
          // One send at a time: a second press before the first lands would send its comments twice (#2003, #2215).
          if (d.sending) return;
          d.sending = true;
          // A comment open for editing goes as last typed, and one typed but not yet added goes too.
          saveEdit(d);
          addComposing(d, b.format === 'app');
          void Promise.resolve(
            submit(
              item,
              ctx,
              'submit',
              // moved and gone are only for the person: the agent gets each comment where it is now.
              { verdict: d.verdict, comments: d.comments.map(({ moved: _m, gone: _g, ...c }) => c) },
              setError,
            ),
          ).finally(() => {
            d.sending = false;
          });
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
            d.sentOn = null;
            rerender();
          },
        },
        l,
      ),
    ),
  );
}
