// The line in each turn’s facts that names the files a conversation keeps, its assets (#2987; designs/architecture/walk-away-uat.md,
// “What agents are told”). Without it, nothing in a turn said a room held any: Codex agents asked the person for what
// the room’s files already said. It names the newest few, so it stays short however many the room keeps.

import { cutText } from '../shared/text-parts.mjs';
import { headOf, roomAssets, roomOf } from './assets.mjs';

/** The most names the line gives, newest first. */
const NAMED = 5;
/** The most characters of one name it gives; list_assets gives the whole. */
const NAME_CHARS = 60;

/**
 * A name as the line quotes it: on one line, cut, in a code span whose backticks are longer than any run in it, so a
 * name can’t close its quote or start a line that reads as Postbox’s own. @param {string} name
 */
function quoted(name) {
  const flat = cutText(name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' '), NAME_CHARS);
  let longest = 0;
  for (const run of flat.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const ticks = '`'.repeat(longest + 1);
  const pad = flat.startsWith('`') || flat.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${flat}${pad}${ticks}`;
}

/**
 * What a turn in this thread says of its conversation’s files, or '' when it keeps none. A topic or side thread’s are
 * its conversation’s (roomOf), as the asset tools read them. Deleted ones aren’t counted.
 * @param {any} state @param {string} threadId
 */
export function turnFiles(state, threadId) {
  const live = roomAssets(state, roomOf(state.threads ?? {}, threadId)).filter((a) => headOf(a)?.sha256);
  if (!live.length) return '';
  live.sort((a, b) => headOf(b).at - headOf(a).at || (a.id < b.id ? -1 : 1));
  const names = live
    .slice(0, NAMED)
    .map((a) => `${quoted(a.name)} (${a.id})`)
    .join(', ');
  const n = live.length;
  if (n === 1) return `This conversation keeps 1 file, its asset: ${names}. read_asset reads it, and list_assets lists it with its versions.`;
  const which = n > NAMED ? `; the newest ${NAMED} are` : ':';
  return `This conversation keeps ${n.toLocaleString('en-US')} files, its assets${which} ${names}. read_asset reads one, search_assets finds words in them, and list_assets lists them all.`;
}
