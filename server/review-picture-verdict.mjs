// Whether a reviewer had received a review’s pictures when it gave its verdict (#2581’s second half, the owner’s
// decision of 24 December 2026), kept on the verdict’s entry (review-comments.mjs, designs/review-state.md, “pictures”).
// It only says so: a verdict is never refused or held for it, as the owner ruled before.

import { leftLines, picturesAt } from './adapters/turn-pictures.mjs';
import { fitWithin, picturesOf } from './review-picture-files.mjs';
import { holdCopies, mayOpen, opensGranted } from './review-picture-grants.mjs';
import { filedOf, receivedOf } from './review-picture-had.mjs';
import { reviewAt } from './review-required.mjs';

/** The names of a review’s pictures at its current revision: its image files, whether or not their bytes are still here. @param {any} it */
const pictureNames = (it) =>
  (it.files ?? []).filter((/** @type {any} */ f) => String(f.type ?? '').startsWith('image/')).map((/** @type {any} */ f) => String(f.name));

/**
 * Whether a reviewer’s session had a review’s pictures at the revision its verdict is on: 'received' when it had each
 * as an image (receivedOf), 'files-given' when some only as a file to open (filedOf), 'not-received' when it lacked
 * any, an only-named one included, and 'none' with no pictures (designs/architecture/review-pictures.md, “The
 * verdict’s flag”). lacks names those it had neither way, which its answer tells it (reviewTold).
 * @param {any} rt @param {any} se @param {any} it @returns {{ had: 'received' | 'files-given' | 'not-received' | 'none', lacks: string[] }}
 */
export function picturesReceived(rt, se, it) {
  const names = pictureNames(it);
  if (!names.length) return { had: 'none', lacks: [] };
  const got = receivedOf(rt, se, it);
  if (names.every((n) => got?.has(n))) return { had: 'received', lacks: [] };
  const given = filedOf(rt, se, it);
  const lacks = names.filter((n) => !given?.has(n));
  return { had: lacks.length ? 'not-received' : 'files-given', lacks };
}

/**
 * review_block for the session’s turn: its verdict keeps whether the reviewer had the review’s pictures, and its answer
 * names those it lacked. They’re looked for once the verdict is written, so looking never holds or refuses one.
 * @param {any} rt @param {any} se @param {any} turn @param {any} args
 */
export async function reviewTold(rt, se, turn, args) {
  /** @type {{ it: any, lacks: string[] } | null} */
  let given = null;
  const answer = await rt.apps.reviewBlock(se.id, args, (/** @type {any} */ by, /** @type {any} */ it) => {
    const { had, lacks } = picturesReceived(rt, by, it);
    given = { it, lacks };
    return had;
  });
  const { it, lacks } = /** @type {{ it: any, lacks: string[] }} */ (given ?? { it: null, lacks: [] });
  if (!answer.ok || !lacks.length) return answer;
  return { ...answer, message: `${answer.message} ${lackedText(it, lacks, await outOfReach(rt, se, turn, it, lacks))}` };
}

/**
 * Which of these pictures no read can give this agent, with why: a file that can’t be read now, or one no message
 * carries that its turn can’t open either, as on a host, or here where it opens only what its turn was let read: that one
 * keeps its path, as a later turn may name it.
 * @param {any} rt @param {any} se @param {any} turn @param {any} it @param {string[]} names
 * @returns {Promise<import('./review-picture-files.mjs').Left[]>}
 */
async function outOfReach(rt, se, turn, it, names) {
  const where = reviewAt(rt, se.threadId, it.id)?.where ?? se.threadId;
  const list = picturesOf(rt.assets, where, it).filter((p) => names.includes(p.name));
  const room = { count: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER };
  const checks = holdCopies();
  try {
    const { left } = await fitWithin(rt.store, where, it, list, room, { files: !turn?.remote, checks });
    const caps = rt.adapters.get(rt.personas.forSession(se)?.backend)?.capabilities;
    const closed = opensGranted(caps, caps?.images === true);
    return left.filter((l) => !l.path || (closed && !mayOpen(turn, l)));
  } finally {
    checks.release();
  }
}

/**
 * What a reviewer is told of the pictures its verdict was given without: the read that gives them, of the revision it
 * judged, and why the rest can’t come. It offers a new review only for a changed verdict, as the same one again is
 * refused (taken). @param {any} it @param {string[]} lacks @param {import('./review-picture-files.mjs').Left[]} never
 */
function lackedText(it, lacks, never) {
  const them = (/** @type {string[]} */ names) => (names.length > 1 ? 'them' : 'it');
  const show = (/** @type {string[]} */ names) => (names.length > 1 ? 'they show' : 'it shows');
  const can = lacks.filter((n) => !never.some((l) => l.name === n));
  const unread = never.filter((l) => l.why === 'unread').map((l) => l.name);
  const other = never.filter((l) => l.why !== 'unread');
  const cannot = other.map((l) => l.name);
  return [
    `You hadn’t received ${lacks.join(', ')}, so your verdict is recorded as given without ${them(lacks)}.`,
    ...(can.length
      ? [
          `${picturesAt(it.id, it.revision ?? 1, can)} gives ${them(can)}, in its answer or with your next turn. Look before you say what ${show(can)}, and if that changes your verdict, send your review again.`,
        ]
      : []),
    ...(unread.length ? [`Postbox couldn’t read ${unread.join(', ')} just now. Don’t say what ${show(unread)} until you’ve seen ${them(unread)}.`] : []),
    ...(cannot.length ? [`No read gives you ${cannot.join(', ')}. Don’t say what ${show(cannot)} until you’ve seen ${them(cannot)}.`] : []),
    ...(other.some((l) => l.path)
      ? [
          'Your turn may open only the files Postbox let it read as it started, and no message carries this kind or size. Its author can show a smaller one, in PNG, JPEG, GIF or WebP.',
        ]
      : []),
    ...leftLines(
      other.filter((l) => !l.path),
      { per: 'a read', of: '', again: '' },
    ),
  ].join(' ');
}
