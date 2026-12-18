// A review block’s comments in one place: the threads on a line (or an app’s part), the person’s draft comments there,
// and the box a new one is written in. A comment on a selection (#179) shows the text it quotes, so it reads the same
// in Preview and in Lines, and an agent’s comment shows its handle (#133). Split out of app/js/review.mjs.

import { renderMarkdown } from '/shared/markdown.mjs';
import { ADDRESSED, authorName, OUTDATED } from '/shared/review-comments.mjs';
import { isPartial } from '/shared/review-wire.mjs';
import { enhanceMarkdown } from './apps.mjs';
import { h, icon, trusted } from './dom.mjs';
import { askComments, standIn } from './review-asks.mjs';
import { commentBox, placeKey, placeOf, quoted } from './review-comment-box.mjs';
import { correctButton, correctingIn, correctionBox, lastMine } from './review-correct.mjs';
import { composed, markOf, parkComment, saveEdit, stopComment } from './review-draft.mjs';
import { foldedIn, isOpen, setOpen, threadLine, unfold } from './review-one-line.mjs';
import { threadActions, threadPlace } from './review-thread-actions.mjs';
import { jumpBack } from './view-jump.mjs';

/** Whether a thread or a comment is on key: an app’s part, or a line. */
const on = (b, x, key) => (b.format === 'app' ? x.anchor === key : x.line === key);
/**
 * @param {any} key  a line, an app’s part, or (in Preview) the anchor of a selection being commented on
 * @param {{ b: any, d: any, done: boolean, threads: any[], rerender: () => HTMLElement, closeComposer: (key: any) => void }} env
 * @returns {HTMLElement[]}
 */
export function threadBox(key, env) {
  const { b, d, done } = env;
  const parts = env.threads.filter((t) => on(b, t, key)).map((t) => threadOf(t, env));
  for (const c of d.comments.filter((x) => on(b, x, key))) parts.push(draftOf(c, env));
  // A reply’s box is drawn in its thread (threadOf).
  if (!done && d.composing === key && key?.threadId === undefined) parts.push(composer(key, env));
  return parts;
}

/**
 * Whether a thread has a place in a review of this format: a part of an app, or a line of a text. One opened again after
 * its review changed format has none (#2217). @param {any} b @param {any} t
 */
export const hasPlace = (b, t) => (b.format === 'app' ? t.anchor : t.line) !== undefined;

/**
 * Threads with no text here to show them on, each with where it was and what it was on: above the draft, those with no
 * place in it; and of a revision whose text wasn’t kept, all of them. @param {any[]} threads @param {any} env
 */
export function threadsAlone(threads, env) {
  const box = h(
    'div.rv-bare',
    threads.map((t) => threadOf(t, { ...env, alone: true })),
  );
  queueMicrotask(() => enhanceMarkdown(box));
  return box;
}

/**
 * A thread the agent keeps on the block: one line, and opened, who said what under it. The person’s last comment in it
 * has Edit, which corrects it (#858); a correction shows as edited, after what they sent. One the person is writing in
 * is open. @param {any} t @param {any} env
 */
function threadOf(t, env) {
  const { d, itemId } = env;
  const correcting = !env.closed && correctingIn(itemId) === t.id;
  // The person’s replies in it, until sent, and the box one is written in (#2215).
  const drafts = d.comments.filter((/** @type {any} */ c) => c.threadId === t.id);
  const replying = !env.done && d.composing?.threadId === t.id;
  const deleted = !t.comments.length;
  const held = correcting || replying || drafts.length > 0;
  // Held open once, it stays open when what held it is gone.
  if (held) setOpen(itemId, t.id);
  const open = isOpen(itemId, t.id);
  const at = {
    open,
    held,
    place: whereOf(t, env),
    alone: Boolean(env.alone),
    status: statusTag(t, env),
    unread: t.comments[0]?.missing ? standIn(env.item) : null,
  };
  const node = h(
    'div.rv-thread',
    { class: t.status === 'resolved' ? 'resolved' : '', 'data-thread': t.id },
    deleted ? h('p.small.dim', 'Your reply in a comment its agent deleted') : threadLine(t, { ...at, toggle: () => toggle(node, t, env) }),
    !open
      ? null
      : [
          oldText(t, env),
          commentsOf(t, env, { correcting, unfoldIn: () => showAll(node, t, env) }),
          correcting ? correctionBox(t, env) : null,
          drafts.map((/** @type {any} */ c) => draftOf(c, env)),
          replying ? replyBox(t, env) : null,
          env.over || replying ? null : threadActions(t, env),
        ],
  );
  return node;
}

/** Where a thread is, as its line says it. @param {any} t @param {any} env */
export const whereOf = (t, { b }) =>
  typeof t.line === 'number' ? `line ${t.line}${t.outdated ? ` of revision ${t.outdated.revision}` : ''}` : (t.anchor ?? placeOf(placeKey(t, b), b));

/**
 * Draws a thread again in its place, and nothing else of the review, as the person pressed something in it: its line, or
 * what held names in it, stays where it is on the screen, though a conversation read at its end
 * would follow what grew.
 * @param {HTMLElement} node @param {any} t @param {any} env @param {string} [held]
 */
function redrawn(node, t, env, held = '.rv-one') {
  const next = threadOf(t, env);
  const role = node.getAttribute('role');
  if (role) next.setAttribute('role', role);
  const top = (node.querySelector(held) ?? node).getBoundingClientRect().top;
  node.replaceWith(next);
  // Its math, diagrams and links, as when the review is drawn: from the box its threads are in, since a
  // link asks the nearest data-thread which conversation it’s in, and the comment thread has one of its own.
  const doc = next.closest('.rv-doc, .rv-pins, .rv-bare');
  if (doc) enhanceMarkdown(doc);
  jumpBack(next.querySelector(held) ?? next, top);
  return next;
}
/** The person pressed its line. @param {HTMLElement} node @param {any} t @param {any} env */
function toggle(node, t, env) {
  setOpen(env.itemId, t.id, !isOpen(env.itemId, t.id));
  /** @type {HTMLElement | null} */ (redrawn(node, t, env).querySelector('.rv-one'))?.focus({ preventScroll: true });
}
/** The person asked for the folded replies: focus goes to the first of them, or to what says it’s loading, whose place it takes. @param {HTMLElement} node @param {any} t @param {any} env */
function showAll(node, t, env) {
  unfold(env.itemId, t.id);
  /** @type {HTMLElement | undefined} */ (redrawn(node, t, env, '.c').querySelectorAll('.c')[1])?.focus({ preventScroll: true });
}

/** A thread’s comments, with those between its first and its newest folded. @param {any} t @param {any} env @param {{ correcting: boolean, unfoldIn: () => void }} at */
function commentsOf(t, env, { correcting, unfoldIn }) {
  const mine = lastMine(t);
  const folded = foldedIn(env.itemId, t);
  const more = folded
    ? h(
        'div.rv-more',
        h('button.btn.sm', { type: 'button', 'data-part': `more:${t.id}`, onclick: unfoldIn }, `Show ${folded} more ${folded === 1 ? 'reply' : 'replies'}`),
      )
    : null;
  const partial = isPartial(t);
  // The words of comments it shows that aren’t here: the 50 below the newest of them.
  const lacks = t.comments.findLastIndex((/** @type {any} */ c, /** @type {number} */ i) => c.missing && (i === 0 || i > folded));
  if (lacks >= 0) queueMicrotask(() => askComments(env.item, env.ctx.threadId, t, lacks + 1));
  // The first reply’s place has the focus as the folded ones are shown, and again once its words are in (block-focus.mjs).
  const part = (/** @type {number} */ i) => ({ tabindex: '-1', 'data-said': `${t.id}:${i}`, 'data-part': i === 1 ? `said:${t.id}` : null });
  // One line for all of a run of them.
  const loading = (/** @type {number} */ i) => (i > folded + 1 && i > 1 && t.comments[i - 1].missing ? null : h('div.c.small.dim', part(i), standIn(env.item)));
  const all = t.comments.map((/** @type {any} */ c, /** @type {number} */ i) => {
    if (i > 0 && i <= folded) return null;
    if (c.missing) return loading(i);
    return h(
      'div.c',
      part(i),
      h(
        'span.meta',
        // An agent’s comment is stored with its handle as @handle, and shows the name alone; the person’s shows You.
        h('b', authorName(c.author).replace(/^@/, '')),
        i === 0 ? quoted(t.quote) : null,
        c.edited ? h('span.status-tag', 'Edited') : null,
        i === mine && !partial && !correcting && !env.closed ? correctButton(t, env) : null,
      ),
      h('div', { html: trusted(renderMarkdown(c.text)) }),
    );
  });
  return [all[0], more, all.slice(1)];
}

/** The line a thread was on, where the text on screen no longer has it. An app’s part has none: its name is where it was. @param {any} t @param {any} env */
function oldText(t, env) {
  if (!t.outdated || typeof t.line !== 'number' || (env.past && !env.alone)) return null;
  return h('blockquote.rv-old', t.outdated.excerpt.split('\n')[t.outdated.row ?? 0]);
}

/**
 * A thread’s status, as its line shows it, and in the draft, where one is while it’s open or the person writes
 * in it, that its text changed (#2213). @param {any} t @param {any} env
 */
function statusTag(t, env) {
  const changed = t.outdated && !env.past ? h('span.status-tag', 'Its text changed') : null;
  if (t.status === OUTDATED) return changed ?? h('span.status-tag', 'Outdated');
  if (t.status === 'resolved') return [h('span.status-tag.ok', icon('check', 'i-sm'), 'Resolved'), changed];
  // Its author resolved it, and its starter hasn’t settled it yet (#2216).
  if (t.status === ADDRESSED) return [h('span.status-tag.ok', 'Addressed'), changed];
  return [h('span.status-tag.open', 'Open'), changed];
}

/** The box a reply is written in, in its thread, focused as it opens. @param {any} t @param {any} env */
function replyBox(t, { d, rerender }) {
  const close = () => {
    stopComment(d);
    // Back to its Reply; a finished thread with nothing written in it has left the draft.
    /** @type {HTMLElement | null} */ (rerender().querySelector(`[data-reply="${CSS.escape(t.id)}"]`))?.focus();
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
    { 'data-drafted': markOf(c) },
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
    was: c.text,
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
    d.comments.push(composed(d, value.trim(), b.format === 'app'));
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
