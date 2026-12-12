// A review thread's controls: Reply, and Resolve or Reopen, as the person presses them, and how each names its thread
// (#2215). Split out of review-threads.mjs, which draws the threads.

import { hasLeft, PERSON } from '/shared/review-comments.mjs';
import { h } from './dom.mjs';
import { startComment } from './review-draft.mjs';

/**
 * A thread as its controls name it, apart from the others: “critic’s thread on line 12”, “your thread on “the quote””,
 * from the thread itself, so drawing a review’s threads costs one pass over them (#2215). @param {any} t
 */
export function threadPlace(t) {
  const by = t.comments[0]?.author;
  const who = by === PERSON ? 'your thread' : `${String(by ?? 'this').replace(/^@/, '')}’s thread`;
  if (typeof t.quote === 'string') return `${who} on “${t.quote.length > 40 ? `${t.quote.slice(0, 39)}…` : t.quote}”`;
  if (typeof t.line === 'number') return `${who} on line ${t.line}${t.outdated ? ` of revision ${t.outdated.revision}` : ''}`;
  return typeof t.anchor === 'string' ? `${who} on ${t.anchor}` : who;
}

/**
 * Reply, and Resolve or Reopen, on any thread, whoever started it (#2215): a reply is a draft until the review is sent;
 * a resolve or reopen is written at once, and its agent hears it. @param {any} t @param {any} env
 */
export function threadActions(t, env) {
  const { d, rerender } = env;
  const where = threadPlace(t);
  const reply = () => {
    startComment(d, { threadId: t.id });
    rerender();
  };
  // A refusal (the thread went outdated, the review closed) says so where it was pressed.
  // One alert, the newest: a second failed press replaces it.
  const said = (/** @type {any} */ e) => {
    row.querySelector('.err')?.remove();
    row.append(h('span.err', { role: 'alert' }, e.message));
  };
  const set = (/** @type {string} */ status, /** @type {string} */ label) =>
    h(
      'button.btn.sm.ghost',
      {
        type: 'button',
        'aria-label': `${label} ${where}`,
        // Resolve becomes Reopen: block-focus.mjs finds it again by this part, not its name (#2215).
        'data-part': `resolve:${t.id}`,
        // Enter held down presses it over and over, as focus goes from Resolve to Reopen: only the first counts.
        onkeydown: (/** @type {KeyboardEvent} */ e) => e.repeat && e.preventDefault(),
        onclick: (/** @type {MouseEvent} */ e) => {
          // Resolved off the draft, it can’t be pressed back (hasLeft): its line in the outdated list takes the focus.
          if (t.outdated && status === 'resolved') /** @type {Element} */ (e.currentTarget).closest('details')?.querySelector('summary')?.focus();
          Promise.resolve(env.act('@status', { threadId: t.id, status })).catch(said);
        },
      },
      label,
    );
  // An addressed thread waits on its starter or the person, who settles it either way (#2216).
  // Reopen stands beside Resolve’s place, never in it: a second click, however late, lands on nothing (#2215).
  const settles = [
    t.status === 'resolved' ? h('span.btn.sm.ghost', { 'aria-hidden': 'true' }, 'Resolve') : set('resolved', 'Resolve'),
    t.status === 'open' ? null : set('open', 'Reopen'),
  ];
  const row = h(
    'div.rv-thread-actions',
    h('button.btn.sm.ghost', { type: 'button', 'data-reply': t.id, 'aria-label': `Reply in ${where}`, onclick: reply }, 'Reply'),
    // Finished with its text gone, only a reply opens it again (hasLeft).
    hasLeft(t) ? null : settles,
  );
  return row;
}
