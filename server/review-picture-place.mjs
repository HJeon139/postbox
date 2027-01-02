// A reviewer’s comment placed by the file name of a picture a Markdown review shows, which has no line of its own: it
// goes on the line that shows the picture. Where that is comes from the page’s renderer, so code, an escaped picture or
// another site’s is never taken for the review’s.

import { basename } from 'node:path';
import { renderMarkdown } from '../shared/markdown.mjs';
import { escapeHtml } from '../shared/markdown-inline.mjs';
import { reviewFileKeys } from '../shared/review-files.mjs';

/** The most lines a refusal names. */
const MOST = 5;

/** The review’s file an anchor names: by its name, else its path, else its path’s last part where one file has it. @param {any[]} files @param {string} anchor */
function fileNamed(files, anchor) {
  const last = files.filter((f) => f.ref && basename(f.ref) === anchor);
  return files.find((f) => f.name === anchor) ?? files.find((f) => f.ref === anchor) ?? (last.length === 1 ? last[0] : undefined);
}

/** The lines each file is shown on, by its name as the renderer writes it. @param {any} item @returns {Map<string, number[]>} */
function linesByFile(item) {
  /** @type {Map<string, number[]>} */
  const lines = new Map();
  const html = renderMarkdown(item.block.content, { positions: true, folds: false, files: reviewFileKeys('', item) });
  let line = 0;
  // Each part drawn follows the mark of the line it came from, and text can hold neither, as its quotes are escaped.
  for (const [, sl, name] of html.matchAll(/ data-sl="(\d+)"| data-name="([^"]*)"/g)) {
    if (sl) line = Number(sl);
    else if (!lines.get(name)?.includes(line)) lines.set(name, [...(lines.get(name) ?? []), line]);
  }
  return lines;
}

/**
 * Places a call’s comments by the pictures they name; the draft is drawn at most once, and only for a comment that
 * needs it. @param {any} item  the review
 */
export function picturePlacer(item) {
  /** @type {Map<string, number[]> | undefined} */
  let lines;
  /** The lines that show the picture a comment’s anchor names, when that’s its only place. @param {any} c @returns {number[]} */
  const shownOn = (c) => {
    if (item.block.format !== 'markdown' || typeof c?.anchor !== 'string') return [];
    if ([c.line, c.region, c.threadId].some((x) => x !== undefined)) return [];
    const file = fileNamed(item.files ?? [], c.anchor);
    if (!file) return [];
    lines ??= linesByFile(item);
    return lines.get(escapeHtml(file.name)) ?? [];
  };
  return {
    shownOn,
    /** The comment as it’s placed: on the one line that shows its picture, else as it was sent. @param {any} c */
    placed: (c) => {
      const at = shownOn(c);
      if (at.length !== 1) return c;
      const { anchor: _, ...rest } = c;
      return { ...rest, line: at[0] };
    },
  };
}

/** What a reviewer is told of the comments placed for it, or ''. @param {any[]} sent @param {any[]} placed */
export const placedText = (sent, placed) =>
  sent.flatMap((c, i) => (c === placed[i] ? [] : [` Your comment on ${c.anchor} is on line ${placed[i].line}, which shows it.`])).join('');

/** How to place a comment that gave no line. @param {any} c @param {number[]} shown  the lines that show the picture it names */
export function howToPlace(c, shown) {
  if (shown.length > 1) {
    const named = shown.slice(0, MOST);
    const end = shown.length > MOST ? `${shown.length - MOST} more` : named.pop();
    return `${c.anchor} is on lines ${named.join(', ')} and ${end}: give the one you mean as line.`;
  }
  return `So give line, the number of the draft’s line it’s about, such as line: 1${c.anchor === undefined ? '' : ', in place of anchor'}.`;
}
