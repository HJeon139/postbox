// A review’s content is the whole current text of what’s reviewed, never a diff of it (#2225). Postbox draws the
// changes itself, from previous to content (app/js/review.mjs), so a unified diff sent as content shows the person
// raw +/- lines and lines they can’t comment on as the draft’s. A block an agent sends is checked here, by Postbox
// (server/block-show.mjs, server/block-update.mjs) and by a remote host in the call (block-updates.mjs), so the
// two can’t disagree. Not in the catalog: a review stored before this still takes comments and answers, which
// validate the stored block again. Pure and node-free, as a host’s shim needs.

import { validateBlock } from './catalog.mjs';
import { withoutFences } from './markdown-plain.mjs';
import { HUNK, startsDiff } from './unified-diff.mjs';

// A patch file reviewed as code is the one case where a diff is the text itself.
const PATCH_LANGUAGE = /^(?:diff|patch)$/i;
const PATCH_FILE = /\.(?:diff|patch|rej)$/i;

/** The first line of text, if a diff starts there, or null. @param {string} text */
function leadingDiff(text) {
  const lines = text.split(/\r\n?|\n/);
  const i = lines.findIndex((l) => l.trim() !== '');
  return i >= 0 && startsDiff(lines, i) ? lines[i] : null;
}

/**
 * The line that shows a review’s content is a diff, or null. Code is a diff only when it starts as one, so a source
 * file with a diff in it, such as a test’s fixture, still shows. A Markdown document is one when it starts as one or
 * has a hunk header outside its code fences, where a document quotes a diff on purpose.
 * @param {any} block  the block as the agent sent it
 */
export function diffLineOf(block) {
  if (block?.type !== 'review' || typeof block.content !== 'string') return null;
  if (block.format === 'code') {
    const patch = PATCH_LANGUAGE.test(String(block.language ?? '')) || PATCH_FILE.test(String(block.filename ?? ''));
    return patch ? null : leadingDiff(block.content);
  }
  if (block.format !== 'markdown') return null;
  const prose = withoutFences(block.content);
  return leadingDiff(prose) ?? prose.split('\n').find((l) => HUNK.test(l)) ?? null;
}

/** Why a review whose content is a diff is refused, quoting the line that shows it. @param {string} line */
const diffError = (line) =>
  `This review’s content is a diff (“${line.length > 80 ? `${line.slice(0, 79)}…` : line}”), so the person would see raw +/- lines. A review’s content is the whole current text of what you’re reviewing, with format “markdown” for a document or “code” for source. To show what changed, also send the earlier text, whole, as previous: Postbox shows the person the diff. To review a patch file itself, send format “code” with language “diff”.`;

/**
 * A block as an agent sends it to show_block or update_block, checked: the catalog’s rules, and a review’s content
 * isn’t a diff. Takes and returns what validateBlock does. @param {any} raw @param {Parameters<typeof validateBlock>[1]} [opts]
 * @returns {ReturnType<typeof validateBlock>}
 */
export function validateSent(raw, opts) {
  const v = validateBlock(raw, opts);
  const line = diffLineOf(raw);
  if (line === null) return v;
  const errors = v.ok ? [diffError(line)] : [...v.errors, diffError(line)];
  return { ok: false, errors, fallback: v.ok ? raw.fallback : v.fallback, reason: 'invalid' };
}
