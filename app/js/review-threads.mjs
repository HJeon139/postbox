// A review block’s comments in one place: the threads on a line (or an app’s part), the person’s draft comments there,
// and the box a new one is written in. A comment on a selection (#179) shows the text it quotes, so it reads the same
// in Preview and in Lines, and an agent’s comment shows its handle (#133). Split out of app/js/review.mjs.

import { renderMarkdown } from '/shared/markdown.mjs';
import { authorName, onDraft, PERSON } from '/shared/review-comments.mjs';
import { cutText } from '/shared/text-parts.mjs';
import { h, icon, trusted } from './dom.mjs';
import { commentBox, placeKey, placeOf, quoted } from './review-comment-box.mjs';
import { correctButton, correctingIn, correctionBox, lastMine } from './review-correct.mjs';
import { composed, parkComment, saveEdit, startComment, stopComment } from './review-draft.mjs';

/** Whether a thread or a comment is on key: an app’s part, or a line. */
const on = (b, x, key) => (b.format === 'app' ? x.anchor === key : x.line === key);
/**
 * @param {any} key  a line, an app’s part, or (in Preview) the anchor of a selection being commented on
 * @param {{ b: any, d: any, done: boolean, rerender: () => HTMLElement, closeComposer: (key: any) => void }} env
 * @returns {HTMLElement[]}
 */
export function threadBox(key, env) {
  const { b, d, done } = env;
  const parts = onDraft(b)
    .filter((t) => on(b, t, key))
    .map((t) => threadOf(t, env));
  for (const c of d.comments.filter((x) => on(b, x, key))) parts.push(draftOf(c, env));
  // A reply’s box is drawn in its thread (threadOf).
  if (!done && d.composing === key && key?.threadId === undefined) parts.push(composer(key, env));
  return parts;
}

/**
 * A thread the agent keeps on the block: who said what, and whether it’s resolved. The person’s last comment in it has
 * Edit, which corrects it (#858); a correction shows as edited, after what they sent. @param {any} t @param {any} env
 */
function threadOf(t, env) {
  const resolved = t.status === 'resolved';
  const mine = lastMine(t);
  const open = !env.closed && correctingIn(env.itemId) === t.id;
  const { d } = env;
  // The person’s replies in it, until sent, and the box one is written in (#2215).
  const replies = d.comments.filter((/** @type {any} */ c) => c.threadId === t.id).map((/** @type {any} */ c) => draftOf(c, env));
  const replying = !env.done && d.composing?.threadId === t.id;
  return h(
    'div.rv-thread',
    { class: resolved ? 'resolved' : '' },
    t.comments.map((c, i) =>
      h(
        'div.c',
        h(
          'span.meta',
          // An agent’s comment is stored with its handle as @handle, and shows the name alone; the person’s shows You.
          h('b', authorName(c.author).replace(/^@/, '')),
          i === 0 ? statusTag(t) : null,
          i === 0 ? quoted(t.quote) : null,
          c.edited ? h('span.status-tag', 'Edited') : null,
          i === mine && !open && !env.closed ? correctButton(t, env) : null,
        ),
        h('div', { html: trusted(renderMarkdown(c.text)) }),
      ),
    ),
    open ? correctionBox(t, env) : null,
    replies,
    replying ? replyBox(t, env) : null,
    // An outdated thread is on no line: its comments read, and the person’s last one corrects, but nothing else acts on it.
    env.done || env.closed || replying || t.outdated ? null : threadActions(t, env),
  );
}

/** A thread’s status, as its first comment shows it: outdated once its text went (#2213). @param {any} t */
function statusTag(t) {
  if (t.outdated) return h('span.status-tag', 'Outdated');
  if (t.status === 'resolved') return h('span.status-tag.ok', icon('check', 'i-sm'), 'Resolved');
  return h('span.status-tag.open', 'Open');
}

/**
 * A thread as its controls name it, apart from the others: “critic’s thread on line 12”, “your thread on “the quote””,
 * from the thread itself, so drawing a review’s threads costs one pass over them (#2215). @param {any} t
 */
function threadPlace(t) {
  const by = t.comments[0]?.author;
  const who = by === PERSON ? 'your thread' : `${String(by ?? 'this').replace(/^@/, '')}’s thread`;
  if (typeof t.quote === 'string') return `${who} on “${t.quote.length > 40 ? `${t.quote.slice(0, 39)}…` : t.quote}”`;
  if (typeof t.line === 'number') return `${who} on line ${t.line}${t.outdated ? ` of revision ${t.outdated.revision}` : ''}`;
  return typeof t.anchor === 'string' ? `${who} on ${t.anchor}` : who;
}

/** How long after a press on Resolve or Reopen another click there is the same press: a double click, or two quick ones. */
const SAME_PRESS = 500;

/**
 * A press on a thread’s Resolve or Reopen, or null for one that isn’t new (#2215). One becomes the other under the pointer, so the
 * second click of a double click, or any press while the first is on its way, would undo it. @param {any} d
 * @param {string} id  the thread’s @param {MouseEvent} e
 */
function newPress(d, id, e) {
  const last = d.pressed?.id === id ? d.pressed : null;
  // A press from the keyboard has no detail: the next one, not a repeat, is meant.
  if (last && (last.onItsWay || (e.detail > 0 && Date.now() - last.at < SAME_PRESS))) return null;
  d.pressed = { id, at: Date.now(), onItsWay: true };
  return d.pressed;
}

/**
 * Reply, and Resolve or Reopen, on any thread, whoever started it (#2215): a reply is a draft until the review is sent;
 * a resolve or reopen is written at once, and its agent hears it. @param {any} t @param {any} env
 */
function threadActions(t, env) {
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
        // Enter held down presses it over and over, as Resolve becomes Reopen under it: only the first counts.
        onkeydown: (/** @type {KeyboardEvent} */ e) => e.repeat && e.preventDefault(),
        onclick: (/** @type {MouseEvent} */ e) => {
          const press = newPress(d, t.id, e);
          if (!press) return;
          Promise.resolve(env.act('@status', { threadId: t.id, status }))
            .catch(said)
            .finally(() => {
              press.onItsWay = false;
            });
        },
      },
      label,
    );
  const row = h(
    'div.rv-thread-actions',
    h('button.btn.sm.ghost', { type: 'button', 'data-reply': t.id, 'aria-label': `Reply in ${where}`, onclick: reply }, 'Reply'),
    t.status === 'resolved' ? set('open', 'Reopen') : set('resolved', 'Resolve'),
  );
  return row;
}

/**
 * The person’s draft replies, and an open reply box, in threads a revision took off the draft (#2213): drawn under it,
 * so what Submit would send is always on screen, to edit, delete or send. @param {any} env
 */
export function strayReplies(env) {
  const { b, d, done } = env;
  const shown = new Set(onDraft(b).map((t) => t.id));
  const ids = new Set(d.comments.filter((/** @type {any} */ c) => c.threadId !== undefined).map((/** @type {any} */ c) => c.threadId));
  if (!done && d.composing?.threadId !== undefined) ids.add(d.composing.threadId);
  return [...ids]
    .filter((id) => !shown.has(id))
    .map((id) => {
      const t = (b.threads ?? []).find((x) => x.id === id) ?? { id, comments: [] };
      const replies = d.comments.filter((/** @type {any} */ c) => c.threadId === id).map((/** @type {any} */ c) => draftOf(c, env));
      const note = h('p.small.dim', `Your reply in ${threadPlace(t)}, whose text is gone from the draft`);
      return h('div.rv-thread.rv-stray', note, replies, !done && d.composing?.threadId === id ? replyBox(t, env) : null);
    });
}

/** The box a reply is written in, in its thread, focused as it opens. @param {any} t @param {any} env */
function replyBox(t, { d, rerender }) {
  const close = () => {
    stopComment(d);
    // Back to its Reply, or, for a thread a revision took off the draft (strayReplies), to its draft reply.
    const n = rerender();
    /** @type {HTMLElement | null} */ (n.querySelector(`[data-reply="${CSS.escape(t.id)}"]`) ?? n.querySelector('.rv-stray [data-draft]'))?.focus();
  };
  return commentBox(d, {
    label: `Reply in ${threadPlace(t)}`,
    mark: 'data-new-comment',
    opened: 'composeFocus',
    fields: ['composingText', 'composingSelection'],
    text: typeof d.composingText === 'string' ? d.composingText : '',
    quote: null,
    saveLabel: 'Add draft reply',
    hint: 'Ctrl+Enter adds it',
    onSave: (value) => {
      if (!value.trim()) return;
      d.comments.push({ threadId: t.id, text: value.trim() });
      close();
    },
    onCancel: close,
  });
}

/**
 * One of the person’s draft comments, until the review is sent: Edit opens it in place (#858), Delete drops it. Which
 * one is open is kept by its place in the draft, which revising the text under it (followLines) keeps.
 * @param {any} c @param {any} env
 */
function draftOf(c, env) {
  const { b, d, done, rerender } = env;
  const at = d.comments.indexOf(c);
  if (!done && d.editing === at) return editorOf(c, at, env);
  const remove = () => {
    d.comments = d.comments.filter((x) => x !== c);
    // The one open for editing keeps its place when one before it goes.
    if (typeof d.editing === 'number' && d.editing > at) d.editing--;
    rerender();
  };
  // One box at a time: a new comment’s box closes, and another edit keeps what was typed in it.
  const edit = () => {
    parkComment(d);
    saveEdit(d);
    d.editFocus = true;
    d.editing = at;
    d.editingText = d.comments[at].text;
    rerender();
  };
  return h(
    'div.rv-thread',
    h(
      'div.c',
      h(
        'span.meta',
        h('b', 'You'),
        h('span.status-tag.draft', 'Draft'),
        // Its quote is gone from the text the agent revised (#179), or its line changed (#123).
        c.gone !== undefined ? h('span.status-tag', 'Its text changed') : c.moved ? h('span.status-tag', 'Its line changed') : null,
        quoted(c.quote ?? c.gone),
        // Each names its comment’s place, so a screen reader tells one draft’s buttons from another’s.
        done
          ? null
          : h(
              'button.btn.sm.ghost',
              {
                type: 'button',
                style: { marginLeft: 'auto' },
                'aria-label': `Edit your comment on ${placeOf(placeKey(c, b), b)}`,
                'data-draft': String(at),
                onclick: edit,
              },
              'Edit',
            ),
        done
          ? null
          : h('button.btn.sm.ghost', { type: 'button', 'aria-label': `Delete your comment on ${placeOf(placeKey(c, b), b)}`, onclick: remove }, 'Delete'),
      ),
      // Drawn as it will be once sent, Markdown and newlines included.
      h('div', { html: trusted(renderMarkdown(c.text)) }),
    ),
  );
}

/**
 * A draft comment open for editing, with its text, on the same line, selection or part: saving replaces its text and
 * keeps where it is; Cancel or Escape leaves it as it was. Either way focus goes back to its Edit button.
 * @param {any} c @param {number} at  its place in the draft @param {any} env
 */
function editorOf(c, at, { b, d, rerender }) {
  const close = (/** @type {string | null} */ value) => {
    if (value !== null && !value.trim()) return;
    d.editingText = value ?? '';
    saveEdit(d);
    /** @type {HTMLElement | null} */ (rerender().querySelector(`[data-draft="${at}"]`))?.focus();
  };
  return commentBox(d, {
    label: `Edit your comment on ${placeOf(placeKey(c, b), b)}`,
    mark: 'data-edit-draft',
    opened: 'editFocus',
    fields: ['editingText', 'editingSelection'],
    text: typeof d.editingText === 'string' ? d.editingText : c.text,
    quote: quoted(c.quote ?? c.gone),
    saveLabel: 'Save comment',
    hint: 'Ctrl+Enter saves it',
    onSave: (value) => close(value),
    onCancel: () => close(null),
  });
}

/** The text a box quoted before a revision took it away, and that it changed. @param {unknown} gone */
const goneQuote = (gone) => (typeof gone === 'string' ? h('span', quoted(gone), ' ', h('span.status-tag', 'Its text changed')) : null);

/** The box a new comment is written in, focused as it opens. @param {any} key @param {any} env */
function composer(key, { b, d, closeComposer }) {
  const add = (/** @type {string} */ value) => {
    const text = value.trim();
    if (!text) return;
    d.comments.push(composed(d, text, b.format === 'app'));
    closeComposer(key);
  };
  return commentBox(d, {
    label: `Comment on ${placeOf(key, b)}`,
    mark: 'data-new-comment',
    opened: 'composeFocus',
    fields: ['composingText', 'composingSelection'],
    text: typeof d.composingText === 'string' ? d.composingText : '',
    quote: typeof key === 'object' ? quoted(key.quote) : goneQuote(d.composingGone),
    saveLabel: 'Add draft comment',
    hint: 'Ctrl+Enter adds it',
    onSave: add,
    onCancel: () => closeComposer(key),
  });
}

/**
 * The threads a revision took the text of (#2213), under the review bar, until the comment log replaces this list
 * (#2217): the owner’s ruling of 11 December 2026, so none is unreadable meanwhile. Each opens to the text it was on
 * (its excerpt) and its comments, where the person can correct their last one as in any thread. Which are open is
 * kept across a repaint, and one the person is correcting is open, so its box stays as it was (#2213).
 * @param {any} env  as threadBox takes it
 */
export function outdatedList(env) {
  const { b, d } = env;
  const gone = (b.threads ?? []).filter((t) => t.outdated);
  if (!gone.length) return [];
  d.openOutdated ??= new Set();
  const items = gone.map((t) => {
    const who = authorName(t.comments[0]?.author ?? '').replace(/^@/, '');
    const what = typeof t.quote === 'string' ? ` “${t.quote.length > 60 ? `${cutText(t.quote, 59)}…` : t.quote}”` : '';
    const open = d.openOutdated.has(t.id) || correctingIn(env.itemId) === t.id;
    const box = h(
      'details.rv-outdated-item',
      { open, ontoggle: () => (box.open ? d.openOutdated.add(t.id) : d.openOutdated.delete(t.id)) },
      h('summary', `${typeof t.line === 'number' ? `Line ${t.line}` : t.anchor} of revision ${t.outdated.revision}${what} · ${who}`),
      h('pre.rv-excerpt', t.outdated.excerpt),
      threadOf(t, env),
    );
    return box;
  });
  return [h('div.rv-outdated', { role: 'group', 'aria-label': 'Outdated comments' }, h('p.small.dim', `Outdated: their text is gone (${gone.length})`), items)];
}
