// The person’s suggested next reply, in an empty composer (#2604; designs/architecture/stand-in.md, “Suggesting the
// person’s next reply”). It shows as the placeholder, marked, only while the box is empty and only when it fits on the
// composer’s one line, so it never makes the composer grow. A click on the empty box, or → there, puts it in the box,
// selected, where Enter sends it as any message and typing replaces it. It asks for nothing: there is nothing to dismiss.

import { S } from './client.mjs';

/**
 * The suggestion for a composer, marked on its box, or null, when the box should show its own help: a topic or side
 * composer, the person turned suggestions off, none was made, or it doesn’t fit the one line.
 * @param {HTMLTextAreaElement} ta @param {string} threadId
 * @param {{ side: boolean, topic: boolean, fits: (text: string) => boolean }} o
 * @returns {string | null}
 */
export function suggested(ta, threadId, { side, topic, fits }) {
  const text = side || topic || S().settings?.suggestions === false ? null : (S().threads[threadId]?.suggestion?.text ?? null);
  const shown = text && fits(text) ? text : null;
  if (shown) ta.dataset.suggestion = shown;
  else delete ta.dataset.suggestion;
  return shown;
}

/** Puts a box’s suggestion in it, as typing would, so the composer saves, sizes and repaints. @param {HTMLTextAreaElement} ta */
function take(ta) {
  const text = ta.dataset.suggestion;
  if (!text || ta.value) return false;
  ta.value = text;
  ta.setSelectionRange(0, text.length); // all of it, so Enter sends it and typing replaces it, never adds to it
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

/** A composer’s box, the one the event is on. @param {EventTarget | null} target */
const boxOf = (target) => (target instanceof HTMLTextAreaElement && target.dataset.suggestion ? target : null);

document.addEventListener('click', (e) => {
  const ta = boxOf(e.target);
  if (ta) take(ta);
});
document.addEventListener('keydown', (e) => {
  const ta = boxOf(e.target);
  if (ta && e.key === 'ArrowRight' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && take(ta)) e.preventDefault();
});
