// The files a review block named and couldn’t take (#2219, designs/architecture/review-media.md, “One bad file is
// skipped”): why each was skipped, in words the agent reads in its answer and the person reads at the file’s place in
// the draft, and the record its item keeps. Every why says what happened and what to do next, and none holds a path.

import { LIMITS, REVIEW_FILES, REVIEW_IMAGES, REVIEW_SKIPPED } from '../shared/limits.mjs';
import { spellings } from '../shared/review-files.mjs';
import { cleanSaid } from '../shared/text-parts.mjs';

/** A file a review shows without, as its item keeps it. @typedef {{ name: string, ref: string | null, why: string }} SkippedFile */

const mib = (/** @type {number} */ bytes) => `${bytes / 1024 / 1024} MiB`;
const SMALLER = 'Send a smaller one, or send it in another review.';

/** Why, by what went wrong: AgentFileError’s codes (agent-files.mjs), the host’s (broker-files.mjs) and storeReviewFiles’s own. */
const WHY = Object.freeze({
  'no-path': 'It has no path. Give the path to the file, then send it again.',
  name: 'Its name can’t be used. A name has only letters, digits, dots, hyphens and underscores, up to 64, and starts with a letter or a digit. Rename it, then send it again.',
  'same-name': 'Another file sent with it has the same name. Give each its own name, then send it again.',
  past: `A review takes ${LIMITS.appFiles} files, and this one came after them. Send it in another review.`,
  'no-folder': 'Its agent’s folder isn’t there to read it from. Check the project’s folder, then send it again.',
  missing: 'There’s no file at its path. Check the path, then send it again.',
  outside: 'It’s outside its agent’s folders, so Postbox didn’t read it. Copy it into one of them, then send it again.',
  'not-file': 'It’s a folder, a pipe or something else that isn’t a file. Send the file itself.',
  unopened: 'Postbox couldn’t open it. Check that its permissions let you read it, then send it again.',
  changed: 'It changed while Postbox read it. Send it again once nothing is writing to it.',
  'too-big': `It’s over ${mib(REVIEW_FILES.fileBytes)}, the most one file can be. Send a smaller one.`,
  // A host’s own code, for its own limit.
  over: `It’s over ${mib(REVIEW_IMAGES.reviewImageBytes)}, the most a picture from a remote host can be, and a remote host can’t send a video yet. Send a smaller picture.`,
  'no-room': 'There isn’t room for it on Postbox’s disk, which keeps 1 GB free. Once some space is freed, its agent can send it again.',
  unkept: 'Postbox couldn’t write it to its own data folder. Once that folder is checked, its agent can send it again.',
  together: `With the files before it, it’s over ${mib(REVIEW_IMAGES.reviewImagesBytes)}, the most they can be together. ${SMALLER}`,
  call: `With the files before it, it’s over what one call from a host can carry, about 12 MB. ${SMALLER}`,
  cut: 'It didn’t arrive whole from the host. Send it again.',
});

/** What went wrong with a file. @typedef {keyof typeof WHY} SkipCode */
/** Whether a code a host sent is one Postbox has words for. @param {unknown} code @returns {code is SkipCode} */
export const isSkipCode = (code) => typeof code === 'string' && Object.hasOwn(WHY, code);

/**
 * The item’s record of a skipped file, cut to what one keeps. Its path is kept only when the draft names the file by
 * it, so no other path reaches the page.
 * @param {{ name: string, path: unknown }} file @param {SkipCode | { why: string }} reason @param {string} content  the draft
 * @returns {SkippedFile}
 */
export function skippedFile({ name, path }, reason, content) {
  const ref = typeof path === 'string' ? cleanSaid(path, REVIEW_SKIPPED.ref) : '';
  // As the page looks it up: a character that only looks like a space is one in both.
  const draft = ref ? cleanSaid(content, Number.POSITIVE_INFINITY) : '';
  return {
    name: cleanSaid(name, REVIEW_SKIPPED.name),
    ref: ref && spellings(ref).some((s) => draft.includes(s)) ? ref : null,
    why: cleanSaid(typeof reason === 'string' ? WHY[reason] : reason.why, REVIEW_SKIPPED.why),
  };
}

/** A skipped file and why, on one line. @param {SkippedFile} file */
export const skippedLine = ({ name, why }) => `${name ? `“${name}”` : 'a file with no name'}: ${why}`;

/**
 * What an agent’s answer says of the files its review was shown without, a line each.
 * @param {SkippedFile[]} skipped @param {number} more  how many past those the item keeps
 */
export function skippedText(skipped, more) {
  const rest = more ? [`Skipped ${more.toLocaleString('en-US')} more files: A review takes ${LIMITS.appFiles} files.`] : [];
  return [...skipped.map((f) => `Skipped ${skippedLine(f)}`), ...rest].map((line) => `\n${line}`).join('');
}

/**
 * What a call’s skipped files change on its review’s item: { skipped } with the new list, or nothing when it’s as it
 * was, or the call named no files.
 * @param {any} item  the item before, or null @param {SkippedFile[] | undefined} given @returns {{ skipped?: SkippedFile[] }}
 */
export const skipsOf = (item, given) => (given && JSON.stringify(given) !== JSON.stringify(item?.skipped ?? []) ? { skipped: given } : {});

/** How an update’s reply names that change, and one in its records of the same files, if there is one. @param {{ skipped?: SkippedFile[], files?: any[] }} skips */
export const skipsNamed = (skips) => [...(skips.files ? ['files'] : []), ...(skips.skipped ? ['skipped files'] : [])];
