// A review line’s Markdown and text in the Lines view (#179), moved from app/js/review.mjs.

import { LIST_ITEM, renderMarkdown } from '/shared/markdown.mjs';
import { toPlainText } from '/shared/markdown-plain.mjs';

/**
 * Bold, italic and code inside a review line, without block structure. A fold shows as its source. files: the
 * review’s attached images (reviewFileKeys, #780), the same keys Preview resolves, so a figure draws here too.
 * @param {string} t @param {ReturnType<typeof import('/shared/review-files.mjs').reviewFileKeys>} [files]
 */
export function inlineMd(t, files) {
  return renderMarkdown(t || ' ', { folds: false, pageOrigin: location.origin, files })
    .replace(/^<p>|<\/p>$/g, '')
    .replace(/^<h\d>|<\/h\d>$/g, '');
}

/** Text to tell one list item from another: what renders, without Markdown or punctuation. @param {string} s */
export const words = (s) => s.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
/** A list item’s first words, as words() gives them. @param {{ rows: { t: string }[] }} u */
export const itemWords = (u) => words(toPlainText(u.rows[0].t.replace(/^(\s*>)+/, '').match(LIST_ITEM)?.[3] ?? '')).slice(0, 12);
