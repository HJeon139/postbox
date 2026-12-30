// What of the person’s a load of the page would lose now, or move in a review they’re in the middle of
// (designs/architecture/page-version.md, “Rows”), so the page doesn’t load itself over it. Words a load keeps don’t count, such as a composer’s, unless the browser didn’t keep them.

import { unsavedApps } from './app-state-save.mjs';
import { drafts, startedAs, wordsIn } from './block-drafts.mjs';
import { client } from './client.mjs';
import { unkeptFiles } from './draft-attachments.mjs';
import { linesOnTheirWay } from './outbox.mjs';
import { unkeptMessages } from './outbox-store.mjs';
import { correctionsIn } from './review-correct.mjs';
import { keptReview } from './review-draft-store.mjs';
import { uploadsGoing } from './uploads-going.mjs';

/** What’s open over the page, or fills it. */
const OPEN = '.backdrop, .menu, .rv-full, .fullscreen';
/**
 * A notice that something of the person’s didn’t go, for the seconds it’s up, since nothing else on the page says so: a file
 * that didn’t upload, or a message that didn’t send. And the agent whose command they picked, which its words don’t name.
 */
const SAID_ONCE = '#toasts [role="alert"], .composer .hint[data-mode="skill"]';
/** The fields whose words are kept or counted elsewhere: a composer’s in the browser, a block’s in its draft. */
const COUNTED = '.composer, [data-block-item]';

/** Each field the person has changed, with what it held before. @type {Map<HTMLInputElement | HTMLTextAreaElement, string>} */
const changed = new Map();
const isField = (/** @type {EventTarget | null} */ el) =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && typeof el.selectionStart === 'number');
addEventListener(
  'beforeinput',
  (e) => {
    const el = /** @type {HTMLInputElement} */ (e.target);
    if (isField(el) && !changed.has(el)) changed.set(el, el.value);
  },
  true,
);

/** Whether a field outside a composer or a block holds something the person typed. */
function typedField() {
  for (const [el, was] of changed)
    if (!el.isConnected) changed.delete(el);
    else if (el.value.trim() && el.value !== was && !el.closest(COUNTED)) return true;
  return false;
}

/** Whether a composer on the page holds words the browser doesn’t. */
const unkeptComposer = () =>
  [.../** @type {NodeListOf<HTMLTextAreaElement>} */ (document.querySelectorAll('.composer textarea'))].some((el) => {
    const key = /** @type {HTMLElement | null} */ (el.closest('.composer'))?.dataset.draft ?? '';
    return Boolean(el.value.trim()) && localStorage.getItem(key) !== el.value;
  });

/** Whether a review’s local answer holds what a load would lose. @param {string} id @param {any} d */
const reviewHolds = (id, d) =>
  (d.composing !== null && Boolean(d.composingText?.trim())) ||
  d.parked.length > 0 ||
  (d.editing !== null && d.editingText !== d.comments[d.editing]?.text) ||
  (d.comments.length > 0 ? !keptReview(id, d) : d.verdict !== 'comment') ||
  correctionsIn(id).some((threadId) => threadId !== null);

/** Whether a choice or a form still asks, in any conversation. @param {string} id */
const asks = (id) => Object.values(client.headers).some((header) => header?.asks?.some((/** @type {any} */ a) => a.id === id));

/** Whether a block’s draft holds something unsent. @param {string} id @param {any} d */
const blockHolds = (id, d) => (Array.isArray(d.comments) ? reviewHolds(id, d) : wordsIn(d) !== startedAs(id) && asks(id));

/** What a person has open in a review, which a load would close: an older revision, a comment thread, a comment box. */
const IN_REVIEW = ['.rv-older', '.rv-one[aria-expanded="true"]', '.reply textarea'].map((part) => `.rv-wide ${part}`).join();
/** Whether the person is in the middle of a review on the page: something in it is open, or its text is selected. */
function reviewing() {
  const picked = getSelection();
  const ends = picked && !picked.isCollapsed ? [picked.anchorNode, picked.focusNode] : [];
  return ends.some((at) => at?.parentElement?.closest('.rv-wide')) || document.querySelector(IN_REVIEW) !== null;
}

/** Whether the page’s own media plays. */
const plays = () => [...document.querySelectorAll('video, audio')].some((m) => !(/** @type {HTMLMediaElement} */ (m).paused));
/** Whether the person is in an agent’s app, which the page can’t see into. */
const inApp = () => document.hasFocus() && document.activeElement instanceof HTMLIFrameElement;

/** What the browser or the server was to keep, and hasn’t: each is asked of the module that keeps it. */
// An upload still going counts after its message is sent too (#2064): a load would stop it, and the file wouldn’t arrive.
const unkept = () => unkeptComposer() || unkeptFiles() || uploadsGoing() || unkeptMessages() || linesOnTheirWay() || unsavedApps();

/** Whether a load now would lose something of the person’s, or move a review under them. Where the browser refuses to say what it keeps, it would. */
export function unsent() {
  try {
    if (document.querySelector(`${OPEN}, ${SAID_ONCE}`) || inApp() || plays() || reviewing()) return true;
    return typedField() || unkept() || [...drafts].some(([id, d]) => blockHolds(id, d));
  } catch {
    return true;
  }
}
