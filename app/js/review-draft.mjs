// The local answer in one review block, and which comment box is open. Kept outside the renderer at its size ceiling.

import { followLines } from '/shared/review-follow.mjs';
import { restoreReviewDraft, SENT } from './review-draft-store.mjs';

/** The first local answer for a review block. @param {string} content */
export const newReviewDraft = (content, verdict = 'comment') => ({
  comments: [],
  composing: null,
  composingText: '',
  composingSelection: null,
  // The text the open box quoted, once a revision took it away: the box stays, on that line, and says so.
  composingGone: null,
  // The region of the app the open new comment is on, if the person marked one (#856), and the box being marked.
  composingRegion: null,
  marking: null,
  // The draft comment open for editing, by its place in comments, and its unsaved text (#858).
  editing: null,
  editingText: '',
  editingSelection: null,
  // New comments’ unfinished text, set aside by Edit, one per place, and whether a box or Edit was just opened.
  parked: [],
  composeFocus: false,
  editFocus: false,
  // Which box last had focus, kept while it’s rebuilt, so a repaint gives focus back only to the box that had it.
  focusedBox: null,
  // Comment unless the person chooses otherwise (#2215); after a verdict, that verdict, which stands until they change
  // it, on the revision it was sent on (sentOn, null for one chosen since and not sent).
  verdict,
  sentOn: null,
  // Lines as they are, or with what the revision changed: 'plain' or 'diff', once it’s first drawn (viewOf).
  view: null,
  error: null,
  on: content,
});

/**
 * Opens one comment box: empty, or with what was typed there before another took its place (parkComment). @param {any} draft
 * @param {any} key @param {any} [region]  the region of an app it’s on, when the person marked one (#856)
 */
export function startComment(draft, key, region = null) {
  // A comment box opened leaves marking a region (#856), and takes the focus.
  draft.marking = null;
  draft.composeFocus = true;
  // Open already, it stays as it is, words and caret.
  if (draft.composing !== null && samePlace(draft.composing, key) && samePlace(draft.composingRegion ?? null, region)) return;
  // One box at a time: an edit open elsewhere keeps what was typed in it, and so does the box this one replaces.
  saveEdit(draft);
  parkComment(draft);
  // Only this place’s text comes back; text set aside for another place waits for its own.
  const at = draft.parked.findIndex((p) => samePlace(p.key, key) && samePlace(p.region ?? null, region));
  const parked = at < 0 ? null : draft.parked[at];
  if (parked) draft.parked = draft.parked.filter((_p, i) => i !== at);
  draft.composing = key;
  draft.composingText = parked ? parked.text : '';
  draft.composingSelection = null;
  draft.composingGone = parked?.gone ?? null;
  draft.composingRegion = region;
}

/** Whether two comment boxes are on the same line, part or selection. @param {any} a @param {any} b */
const samePlace = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Closes a comment’s or a reply’s box as another opens (#858, #2217), setting aside what was typed in it: reopening the
 * same line, part, selection or reply brings it back, whatever was opened in between. A region marked on an app can’t be reopened, so what was
 * typed on one becomes its draft comment instead (#856). @param {any} draft
 */
export function parkComment(draft) {
  const key = draft.composing;
  const region = draft.composingRegion ?? null;
  if (region && key !== null && draft.composingText.trim()) return addComposing(draft, true);
  const other = (/** @type {any} */ p) => !samePlace(p.key, key) || !samePlace(p.region ?? null, region);
  if (key !== null && draft.composingText.trim())
    draft.parked = [...draft.parked.filter(other), { key, region, text: draft.composingText, gone: draft.composingGone }];
  stopComment(draft);
}

/**
 * A new comment at a box’s place: a selection carries its own place, an app review’s key is a part, or a region the
 * person marked (#856), and any other is a line. @param {any} key @param {string} text @param {boolean} app  whether
 * the review is of an app @param {any} [region]  the region of the app it’s on
 */
export function commentAt(key, text, app, region = null) {
  if (typeof key === 'object') return { ...key, text };
  if (app) return region ? { anchor: key, region, text } : { anchor: key, text };
  return { line: key, text };
}

/**
 * Adds what is typed in the open new comment’s box as a draft comment, when it isn’t blank, so submitting never drops
 * it: the person sees it in the box, and Submit sends what they see. @param {any} draft @param {boolean} app
 */
export function addComposing(draft, app) {
  const text = typeof draft.composingText === 'string' ? draft.composingText.trim() : '';
  if (draft.composing !== null && text) draft.comments = [...draft.comments, composed(draft, text, app)];
  stopComment(draft);
}

/**
 * The open box’s new comment, with the text it quoted if a revision took that away, so the draft says so as the box did.
 * @param {any} draft @param {string} text @param {boolean} app
 */
export function composed(draft, text, app) {
  const c = commentAt(draft.composing, text, app, draft.composingRegion);
  return typeof draft.composingGone === 'string' ? { ...c, gone: draft.composingGone } : c;
}

/** Closes the open comment box and forgets its unfinished text. @param {any} draft */
export function stopComment(draft) {
  draft.composing = null;
  draft.composingText = '';
  draft.composingSelection = null;
  draft.composingGone = null;
  draft.composingRegion = null;
}

/**
 * The person’s draft of a review, kept by item, and started from what was kept over a reload (#1144). Once they’ve
 * submitted it, its comments are the block’s threads (#1143). Until the answer comes back the draft may still hold
 * them, so it’s emptied then, and they aren’t drawn twice.
 * @param {any} item @param {string} content @param {(id: string, make: () => any) => any} draft  the blocks’ draft store
 */
export function reviewDraft(item, content, draft) {
  const standing = item.answered ? item.answer : null;
  const start = () => ({ ...newReviewDraft(content, standing?.values?.verdict), sentOn: standing?.values?.verdict ? (standing.revision ?? 1) : null });
  const d = draft(item.id, () => restoreReviewDraft(item.id, item, start()));
  // A newer revision asks again: the verdict sent on the one before isn’t the person’s on this text (decision 3).
  if (!item.answered && d.sentOn !== null && (item.priorAnswer?.revision ?? 0) >= d.sentOn) Object.assign(d, { verdict: 'comment', sentOn: null });
  // The review stays open after a send (#2215): only what a send took leaves the draft, and what’s written since stays.
  dropSent(d, item.answer?.action === 'submit' ? item.answer : item.priorAnswer);
  return d;
}

/**
 * Closes the draft comment open for editing, keeping what was typed in it when it isn’t blank (#858), so opening
 * another box or submitting never drops it. @param {any} draft
 */
export function saveEdit(draft) {
  const at = draft.editing;
  const text = typeof draft.editingText === 'string' ? draft.editingText.trim() : '';
  if (typeof at === 'number' && text && draft.comments[at]) draft.comments = draft.comments.map((c, i) => (i === at ? { ...c, text } : c));
  draft.editing = null;
  draft.editingText = '';
  draft.editingSelection = null;
}

/** A comment box’s place, a line or a selection, followed into the revised text as its comments are (#123). */
function follow(key, from, to) {
  // A reply’s box is in its thread, wherever the thread is (#2215).
  if (typeof key === 'object' && key.threadId !== undefined) return key;
  const [c] = followLines([typeof key === 'number' ? { line: key } : key], from, to);
  return typeof c.col === 'number' ? c : (c.line ?? null);
}

/** A box’s place after a revision, with the quote it was on once that’s gone. @param {any} key @param {any} gone @param {string} from @param {string} to */
function followed(key, gone, from, to) {
  if (key === null || typeof key === 'string') return { key, gone };
  const at = follow(key, from, to);
  return { key: at, gone: typeof at === 'number' ? (key.quote ?? gone) : gone };
}

/**
 * The open comment box, and the text set aside for one (#858), go with their line or selection when the agent revises
 * the text. A box whose quote is gone stays on its line, and keeps the quote to say its text changed. An app’s part (a
 * string) stays. @param {any} draft @param {string} from @param {string} to
 */
export function followOpen(draft, from, to) {
  const open = followed(draft.composing, draft.composingGone, from, to);
  draft.composing = open.key;
  draft.composingGone = open.gone;
  draft.parked = draft.parked.map((p) => ({ ...p, ...followed(p.key, p.gone, from, to) }));
}

/**
 * The comments an answer sends (#518), marked as it goes with the revision it answered and when it went, under that
 * answer’s own key: two answers can be on their way at once (a double click), and one refused mustn’t unmark what the
 * other sent. When it went tells this click’s own answer apart from another page’s answer that landed before the
 * click. A spread copies the marks, as followLines copies a comment, and JSON leaves them out, so they don’t reach the
 * answer; what a reload keeps has them apart (review-draft-store.mjs).
 */
let answers = 0;

/**
 * Marks the comments an answer sends for a revision, and returns the answer’s key.
 * @param {any} d  the review’s draft, if it has one @param {number} revision
 */
export function markSent(d, revision) {
  const key = String(++answers);
  const mark = { revision, at: Date.now() };
  for (const c of Array.isArray(d?.comments) ? d.comments : []) c[SENT] = { ...c[SENT], [key]: mark };
  if (d && 'sentOn' in d) d.sentOn = revision;
  return key;
}

/**
 * An answer that went: what it sent leaves the draft at once, by its own mark, with no clock compared, so a page whose
 * clock runs ahead of the server’s never keeps a sent comment as a draft (#2215). @param {any} d @param {string} key
 */
function dropMarked(d, key) {
  if (Array.isArray(d?.comments)) d.comments = d.comments.filter((/** @type {any} */ c) => !c[SENT]?.[key]);
}

/**
 * An answer that landed: a block’s draft goes, but a review stays open (#2215), so only what this answer sent leaves
 * its draft. @param {Map<string, any>} drafts @param {any} item @param {string} key  the answer’s, from markSent
 */
export function sentNow(drafts, item, key) {
  if (item.block?.type === 'review') dropMarked(drafts.get(item.id), key);
  else drafts.delete(item.id);
}

/** An answer that didn’t go: what it sent is unsent again, unless another answer sent it too. @param {any} d @param {string} key */
export function unmarkSent(d, key) {
  if (d && 'sentOn' in d) d.sentOn = null;
  for (const c of Array.isArray(d?.comments) ? d.comments : []) {
    const { [key]: _, ...rest } = c[SENT] ?? {};
    c[SENT] = rest;
  }
}

/**
 * A newer revision drawn after an answer that landed (its `priorAnswer`, which the page may never have drawn answered:
 * a page elsewhere, a resync): the comments that answer sent are the block’s threads now, or, from a dismissal,
 * discarded with it, so they leave the draft here, where the block is drawn, and the person sees the draft they send
 * (#518). Only an answer that landed takes them: one the server refused as stale left them the person’s. The answer
 * that landed may be for the revision they were sent for or a later one, but not one that landed before they were sent:
 * another page’s answer that landed before this page’s click, drawn late, leaves what the click sent, which the server
 * refuses. `landed.at` is the server’s Date.now() as the answer landed (server/blocks.mjs, act), and the mark’s is the
 * page’s, on the same computer: a page clock running ahead of the server’s would keep a sent comment as a draft. What
 * they started on the newer revision stays, and so does the verdict on screen. An edit open is saved first, since it’s
 * kept by its place in the comments.
 * @param {any} d @param {{ action: string, revision: number, at: number } | undefined} landed
 */
function dropSent(d, landed) {
  if (!landed) return;
  const taken = (/** @type {any} */ c) => Object.values(c[SENT] ?? {}).some((mark) => mark.revision <= landed.revision && landed.at >= mark.at);
  if (!d.comments.some(taken)) return;
  saveEdit(d);
  d.comments = d.comments.filter((/** @type {any} */ c) => !taken(c));
}
