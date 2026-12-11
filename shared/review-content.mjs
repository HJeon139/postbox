// A review’s content is the whole current text of what’s reviewed, never a diff of it (#2225). Postbox draws the
// changes itself, from previous to content (app/js/review.mjs), so a unified diff sent as content shows the person
// raw +/- lines and lines they can’t comment on as the draft’s. show_block and update_block refuse it, for every
// backend: Postbox where the agent’s call lands (server/ui-tools.mjs), and a remote host in the call
// (block-updates.mjs). Not in the catalog: a review stored before this still takes comments and answers, which
// validate the stored block again. Pure and node-free, as a host’s shim needs.

// A unified diff’s hunk header, “@@ -1,4 +1,5 @@”: every diff tool writes one, and a draft never starts a line so.
const HUNK = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m;
// A fenced code block in Markdown, where a document may quote a diff on purpose.
const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm;
// A patch file reviewed as code is the case where a diff is the text itself.
const PATCH = /\.(?:diff|patch)$/i;

/**
 * Why a review block can’t take its content, a diff, or null. @param {any} block  the block as the agent sent it
 * @param {string} undone  what didn’t happen, such as “The block wasn’t shown.” @returns {string | null}
 */
export function diffAsContent(block, undone) {
  if (block?.type !== 'review' || typeof block.content !== 'string') return null;
  if (block.format === 'code' && (block.language === 'diff' || PATCH.test(String(block.filename ?? '')))) return null;
  const text = block.format === 'markdown' ? block.content.replace(FENCE, '') : block.content;
  if (!HUNK.test(text)) return null;
  return `This review’s content is a diff (it has a hunk header such as “@@ -1,4 +1,5 @@”), so the person would see raw +/- lines. A review’s content is the whole current text of what you’re reviewing, with format “markdown” for a document or “code” for source. To show what changed, also send the earlier text, whole, as previous: Postbox shows the person the diff. To review a patch file itself, send format “code” with language “diff”. ${undone}`;
}
