// Where the person was reading in each transcript, kept while its view is rebuilt around it (opening or closing the
// pane), so a rebuild doesn’t move them; and over a load the page makes itself (page-version.mjs), in the browser’s
// session storage, with the composer’s focus and caret.

/** @typedef {{ anchor: { key: string, at: number } | null, unseen: number }} Place  a message, and where it was in the window */

const KEY = 'pb-place';
/** @type {Map<string, Place>} */
const kept = new Map();
/** What gives each mounted transcript’s place, or null while it follows the end. @type {Map<string, () => Place | null>} */
const mounted = new Map();
const keyOf = (/** @type {string} */ threadId, /** @type {boolean} */ inPanel) => `${inPanel}:${threadId}`;

/** Where a transcript about to mount was, if it’s rebuilt or the page loaded itself. @param {string} threadId @param {boolean} inPanel */
export const placeOf = (threadId, inPanel) => kept.get(keyOf(threadId, inPanel));
/** The message to load a conversation around, before its first draw. @param {string} threadId */
export const placedAt = (threadId) => (placeOf(threadId, false) ?? placeOf(threadId, true))?.anchor?.key ?? null;

/** The message the person reads in a conversation on the page, or null while they follow its end. @param {string} threadId */
export const readingAt = (threadId) => (mounted.get(keyOf(threadId, false)) ?? mounted.get(keyOf(threadId, true)))?.()?.anchor?.key ?? null;

/** A transcript is on the page: what gives its place. @param {string} threadId @param {boolean} inPanel @param {() => Place | null} keep */
export function placing(threadId, inPanel, keep) {
  mounted.set(keyOf(threadId, inPanel), keep);
  // What a load kept is for the first view drawn, in this task.
  queueMicrotask(() => {
    kept.delete(keyOf(threadId, inPanel));
    refocus();
  });
}

/** A transcript goes: its place is kept for the one this task mounts in its stead. @param {string} threadId @param {boolean} inPanel @param {Place | null} where */
export function placed(threadId, inPanel, where) {
  const key = keyOf(threadId, inPanel);
  mounted.delete(key);
  if (!where) return;
  kept.set(key, where);
  queueMicrotask(() => kept.delete(key));
}

/** Keeps every place, and the focused composer’s caret, for the page about to load. Throws where the browser keeps nothing. */
export function keepPlaces() {
  const places = [...mounted].flatMap(([key, keep]) => {
    const where = keep();
    return where?.anchor ? [[key, { anchor: { key: where.anchor.key, at: where.anchor.at }, unseen: where.unseen }]] : [];
  });
  const at = /** @type {HTMLTextAreaElement | null} */ (document.activeElement?.closest('#composer-input, #side-input') ?? null);
  const focus = at && { id: at.id, start: at.selectionStart, end: at.selectionEnd };
  sessionStorage.setItem(KEY, JSON.stringify({ places, focus }));
}

/** @type {{ id: string, start: number, end: number } | null} */
let focus = null;
/** What the page before this one kept, taken once, as the page starts. Another version may have written it. */
function takePlaces() {
  try {
    const was = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    sessionStorage.removeItem(KEY);
    for (const [key, where] of was?.places ?? [])
      if (typeof key === 'string' && typeof where?.anchor?.key === 'string' && Number.isFinite(where.anchor.at))
        kept.set(key, { anchor: { key: where.anchor.key, at: where.anchor.at }, unseen: Number(where.unseen) || 0 });
    if (typeof was?.focus?.id === 'string') focus = was.focus;
  } catch {} // none kept, or not as this version writes it: the page opens as any does
}
takePlaces();

/** Gives the composer its focus and caret back, once, if it’s on the page and nothing else has focus. */
function refocus() {
  const el = focus && /** @type {HTMLTextAreaElement | null} */ (document.getElementById(focus.id));
  if (!focus || !el || document.activeElement !== document.body) return;
  el.focus({ preventScroll: true });
  el.setSelectionRange(focus.start, focus.end);
  focus = null;
}
