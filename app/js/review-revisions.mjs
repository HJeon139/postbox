// A review’s revisions (#2213, designs/review-experience.md, “Older revisions”): the menu in its header, as an agent app’s
// version menu is (apps.mjs), and the older one the person is reading, read-only, with the finished comments made on it
// on the words they were about. The server files each thread under the revision it was started on (item.past).

import { hasLeft, OUTDATED } from '/shared/review-comments.mjs';
import { verdictsOn } from '/shared/review-states.mjs';
import { ago, h, icon, plural } from './dom.mjs';
import { saidBy } from './profile-tab.mjs';
import { correctionsIn } from './review-correct.mjs';
import { verdictDid } from './review-receipt.mjs';
import { revisionOf } from './review-view.mjs';
import { isMissing } from './review-whole.mjs';
import { otherPerson } from './speaker-line.mjs';
import { openMenu, toast } from './ui.mjs';
import { jumpTo } from './view-jump.mjs';

/** The older revision each review shows, with its text, or null for one whose text wasn’t kept. @type {Map<string, { revision: number, text: string | null }>} */
const viewing = new Map();

/** Whether a thread is done: settled, or its text gone with no reply since. @param {any} t */
const finished = (t) => t.status === 'resolved' || hasLeft(t);

/** The finished threads started on a revision, each where it was there. @param {any} b @param {any} entry  of item.past */
const finishedOn = (b, entry) => {
  const byId = new Map((b.threads ?? []).map((/** @type {any} */ t) => [t.id, t]));
  return entry.threads.flatMap((/** @type {any} */ at) => (byId.has(at.id) && finished(byId.get(at.id)) ? [{ ...byId.get(at.id), ...at }] : []));
};

/** Threads the person resolved on the revision on screen: each stays where it was pressed until the next one. @type {Map<string, { revision: number, ids: Set<string> }>} */
const settled = new Map();
/** Keeps a thread in the draft until the next revision, though it’s done. @param {any} item @param {string} threadId */
export function stays(item, threadId) {
  const revision = item.revision ?? 1;
  if (settled.get(item.id)?.revision !== revision) settled.set(item.id, { revision, ids: new Set() });
  settled.get(item.id)?.ids.add(threadId);
}

/**
 * The threads the person is writing in: a draft reply, a correction, or a reply’s box, open or set aside for another with
 * their words in it. @param {any} item @param {any} d
 */
export function writingIn(item, d) {
  const boxes = [d.composing, ...d.parked.map((/** @type {any} */ p) => p.key)];
  const ids = [...d.comments.map((/** @type {any} */ c) => c.threadId), ...boxes.map((key) => key?.threadId), ...correctionsIn(item.id)];
  return new Set(ids.filter((id) => typeof id === 'string'));
}

/**
 * The threads the draft shows: all but those that finished on an older revision, which are read there. One the person is
 * writing in stays, whatever becomes of it, so what Submit would send is always on screen; one whose text is gone is on
 * the line it had, or the last. @param {any} item @param {any} b @param {any} d  the person’s draft @param {number} last  how many lines the draft has
 */
export function inDraft(item, b, d, last) {
  const filed = new Set((item.past ?? []).flatMap((/** @type {any} */ e) => finishedOn(b, e).map((/** @type {any} */ t) => t.id)));
  const writing = writingIn(item, d);
  const pressed = settled.get(item.id);
  const kept = (/** @type {string} */ id) => writing.has(id) || (pressed?.revision === (item.revision ?? 1) && pressed?.ids.has(id));
  const threads = b.threads ?? [];
  const shown = threads.filter((/** @type {any} */ t) => !filed.has(t.id) || kept(t.id));
  // A thread its agent deleted, with the person’s unsent reply in it; one may just not be here yet.
  const gone = isMissing(item) ? [] : [...writing].filter((id) => !threads.some((/** @type {any} */ t) => t.id === id));
  return [
    // In an app’s review a line is only where a comment was, before its format changed.
    ...shown.map((/** @type {any} */ t) => (t.outdated && typeof t.line === 'number' && b.format !== 'app' ? { ...t, line: Math.min(t.line, last) } : t)),
    ...gone.map((id) => ({ id, status: OUTDATED, line: last, anchor: 'the whole app', comments: [] })),
  ];
}

/**
 * The older revision the person opened, as the review draws it: its number, its text, and its finished threads; or null
 * on the current one. @param {any} item @param {any} b
 */
export function viewed(item, b) {
  const at = viewing.get(item.id);
  const entry = at && (item.past ?? []).find((/** @type {any} */ e) => e.revision === at.revision);
  if (!entry) return null;
  // What its text was then; one from before that was kept is drawn as today’s.
  const title = titleOf(item.past, entry.revision);
  const was = { ...(entry.format ? { format: entry.format, language: entry.language } : {}), ...(title === undefined ? {} : { title }) };
  return { ...at, was, kept: Boolean(entry.sha256), threads: finishedOn(b, entry), files: filesOn(item, entry.revision) };
}

/** A revision’s title, kept with it only where the next one’s differs: its own, or the first kept after it; none is today’s. @param {any[]} past @param {number} revision */
const titleOf = (past, revision) => past.find((e) => e.revision >= revision && e.title !== undefined)?.title;

const NOT_KEPT = 'It was replaced since, and a review keeps the 8 files it replaced last.';
/**
 * The files an older revision showed (#2219), as the item’s own: kept with it only where the next one’s differ, as its
 * title is, so none is the item’s, now or at the first kept after it. One the review no longer has says so at its place.
 * @param {any} item @param {number} revision @returns {{ id: string, files: any[], skipped: any[] }}
 */
function filesOn(item, revision) {
  const kept = item.past.find((/** @type {any} */ e) => e.revision >= revision && e.files !== undefined);
  if (!kept) return item;
  const has = [...(item.files ?? []), ...(item.pastFiles ?? [])];
  const then = kept.files.map((/** @type {any[]} */ [name, ref, sha256]) => {
    const file = has.find((x) => x.name === name && x.sha256 === sha256);
    return file ? { ...file, ref } : { name, ref, why: NOT_KEPT };
  });
  return {
    id: item.id,
    files: then.filter((/** @type {any} */ f) => !f.why),
    skipped: [...then.filter((/** @type {any} */ f) => f.why), ...(kept.skipped ?? [])],
  };
}

/** “4 resolved, 1 outdated”, or nothing, of the threads started on a revision. @param {any} item @param {any} entry  of its past */
function counts(item, entry) {
  const threads = item.review ? [] : finishedOn(item.block, entry);
  const n = threads.filter((/** @type {any} */ t) => t.status === 'resolved').length;
  const [resolved, outdated] = item.review ? (item.review.finished[entry.revision] ?? [0, 0]) : [n, threads.length - n];
  return [resolved ? `${resolved} resolved` : '', outdated ? `${outdated} outdated` : ''].filter(Boolean).join(', ');
}

/** @param {any} r  a verdict’s entry */
function whoSaid(r) {
  if (!r.person) return r.handle;
  return otherPerson(r) ? saidBy(r) : 'you';
}
/** What was said of a revision as a whole: each reviewer’s verdict on it, but a plain comment’s. @param {any} item @param {number} revision */
const verdictLines = (item, revision) => verdictsOn(item, revision).map((/** @type {any} */ r) => `${whoSaid(r)} ${verdictDid(r.verdict)} it`);

/**
 * A kept revision’s text, or null when it wasn’t kept. Undefined when it didn’t load, which the person is told.
 * @param {any} item @param {number} revision @param {string} threadId @returns {Promise<string | null | undefined>}
 */
async function textOf(item, revision, threadId) {
  if (!(item.past ?? []).find((/** @type {any} */ e) => e.revision === revision)?.sha256) return null;
  const r = await fetch(`/api/threads/${threadId}/items/${item.id}/revisions/${revision}`).catch(() => null);
  if (r?.ok) return r.text();
  if (r?.status === 404) return null;
  toast({ title: `Revision ${revision} didn’t load`, text: 'Check that Postbox is running, then open it again.', level: 'error' });
}

/**
 * Notes that the person asked for something that takes a moment, and returns whether they’ve gone on to something else
 * since, by a press or a key: what comes late then changes nothing under them. A redraw isn’t the person.
 */
export function movedOn() {
  let went = false;
  const heard = new AbortController();
  for (const m of ['pointerdown', 'keydown']) addEventListener(m, () => (went = true), { capture: true, once: true, signal: heard.signal });
  return () => {
    heard.abort();
    return went;
  };
}

/** How many times the person has picked a revision: only the newest pick opens one, however it was pressed. */
let picks = 0;

/** Opens a revision: the current one at once, an older one once its text is here, unless the person went on meanwhile. @param {any} item @param {number} revision @param {number} current @param {any} ctx */
async function open(item, revision, current, ctx) {
  const pick = ++picks;
  const went = movedOn();
  if (revision === current) viewing.delete(item.id);
  else {
    const text = await textOf(item, revision, ctx.threadId);
    if (text === undefined || went() || pick !== picks) return;
    viewing.set(item.id, { revision, text });
  }
  /** @type {HTMLElement | null | undefined} */ (redraw(item, ctx)?.querySelector('.rv-revision'))?.focus({ preventScroll: true });
}

/**
 * Draws the review that’s on the page now, and gives it: a text takes a moment to come, and the block that asked for it
 * may have been drawn again since. @param {any} item @param {{ rerender: () => void }} ctx @returns {HTMLElement | null}
 */
export function redraw(item, ctx) {
  ctx.rerender();
  return document.querySelector(`[data-block-item="${CSS.escape(item.id)}"]`);
}

/** Goes back to the draft, at a thread in it, and gives it. @param {any} item @param {any} ctx @param {string} threadId */
export function backToThread(item, ctx, threadId) {
  viewing.delete(item.id);
  const thread = redraw(item, ctx)?.querySelector(`[data-thread="${CSS.escape(threadId)}"]`);
  if (thread) jumpTo(thread);
  return thread;
}

/** The text Changes compares with, when the review doesn’t carry it: the revision before, as kept. @type {Map<string, { revision: number, text: string }>} */
const before = new Map();

/**
 * What the draft is compared with: the text the person first saw on this page, or the one before this revision, which
 * the review carries or the server kept; with its revision’s number. Null with none in hand. @param {any} item @param {any} b
 * @param {{ block: any, revision: number } | null} stale  what the page first drew, if the agent revised it since
 */
export function comparedWith(item, b, stale) {
  const revision = revisionOf(item, b) - 1;
  if (stale) return { revision: stale.revision, text: String(stale.block.content ?? '') };
  if (b.previous) return { revision, text: String(b.previous) };
  const kept = before.get(item.id);
  return kept?.revision === revision ? kept : null;
}

/** Whether there’s a text to compare with that isn’t in hand yet. @param {any} item @param {any} b */
export const canCompare = (item, b) => Boolean((item.past ?? []).find((/** @type {any} */ e) => e.revision === revisionOf(item, b) - 1)?.sha256);

/** Brings the revision before from the server, for Changes. @param {any} item @param {any} b @param {string} threadId @returns {Promise<boolean>} */
export async function loadBefore(item, b, threadId) {
  const revision = revisionOf(item, b) - 1;
  const text = await textOf(item, revision, threadId);
  if (typeof text === 'string') before.set(item.id, { revision, text });
  return typeof text === 'string';
}

/**
 * The header’s menu: the revision on screen and when, and every other one, newest first, with what finished on it.
 * @param {any} item @param {any} b @param {any} ctx
 */
export function revisionMenu(item, b, ctx) {
  const current = revisionOf(item, b);
  const on = viewing.get(item.id)?.revision ?? current;
  const past = item.past ?? [];
  const came = item.revisedAt ?? item.updatedAt ?? item.at;
  const at = on === current ? came : past.find((/** @type {any} */ e) => e.revision === on)?.at;
  const row = (/** @type {number} */ revision, /** @type {string} */ label, /** @type {string[]} */ about) => ({
    label,
    desc: about.filter(Boolean).join(' · ') || null,
    icon: revision === on ? 'check' : null,
    current: revision === on,
    run: () => void open(item, revision, current, ctx),
  });
  // As wide as its longest words, whichever revision is on screen, so the header’s other controls stay where they are.
  const words = [`Revision ${current} · updated ${ago(came)}`, ...past.map((/** @type {any} */ e) => `Revision ${e.revision}${e.at ? ` · ${ago(e.at)}` : ''}`)];
  const widest = words.reduce((a, b) => (b.length > a.length ? b : a));
  const rows = () => [
    { heading: 'Revisions' },
    row(current, `Revision ${current}`, [ago(came), 'current', ...verdictLines(item, current)]),
    ...past.toReversed().map((/** @type {any} */ e) => {
      const n = counts(item, e);
      return row(e.revision, `Revision ${e.revision}${n ? ` · ${n}` : ''}`, [e.at ? ago(e.at) : '', ...verdictLines(item, e.revision)]);
    }),
  ];
  return h(
    'button.btn.sm.rv-revision',
    {
      type: 'button',
      id: `rv-revision-${item.id}`,
      // Its words change with each revision and each minute: block-focus.mjs finds it by this (#2241).
      'data-part': 'revision',
      'data-widest': widest,
      'aria-haspopup': 'menu',
      onclick: (/** @type {any} */ e) => openMenu(e.currentTarget, rows(), { label: 'Revisions', className: 'versions' }),
    },
    h('span', `Revision ${on}`, at ? h('span.rv-when', ` · ${on === current ? 'updated ' : ''}${ago(at)}`) : null),
    icon('down', 'i-sm'),
  );
}

/** The line over an older revision, as an older app version’s: which it is, and the way back. @param {any} item @param {any} b @param {any} past @param {any} ctx */
export function viewedNote(item, b, past, ctx) {
  const n = past.threads.length;
  const why = past.kept ? ' Its text can’t be shown: the file is missing or damaged.' : ' Its text wasn’t kept.';
  const kept = past.text === null && b.format !== 'app' ? why : '';
  const back = () => void open(item, revisionOf(item, b), revisionOf(item, b), ctx);
  return h(
    'div.app-note.rv-older',
    { role: 'status' },
    icon('clock'),
    h(
      'span',
      `Viewing revision ${past.revision}, read-only${n ? `, with ${plural(n, 'finished comment')} on it` : ''}.${kept} `,
      h('button.btn.sm.ghost', { type: 'button', 'data-part': 'revision-back', onclick: back }, `Back to revision ${revisionOf(item, b)}`),
    ),
  );
}
