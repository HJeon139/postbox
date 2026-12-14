// A review as an agent reads it, in its history, read_conversation and read_message (#153, #179): its revision and where it
// stands, its draft, and its comments by thread.

import { authorName, commentAt, PERSON, underLine } from '../shared/review-comments.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { fenced } from './helpers.mjs';
import { skippedLine } from './review-skips.mjs';
import { standsText } from './review-stands.mjs';

const lines = (/** @type {string[]} */ xs) => xs.map((x) => `- ${x}`).join('\n');

/**
 * Its parts, in order. It starts with its revision, which a verdict names, and where it stands (#2221).
 * @param {any} store @param {any} it  the review’s item @param {string} [to]  the handle of the agent reading it @returns {string[]}
 */
export function reviewText(store, it, to) {
  const b = it.block;
  /** @type {string[]} */
  const out = [];
  out.push(`Revision ${it.revision ?? 1}.${it.closed ? '' : ` ${standsText(store, it, to)}`}`);
  if (b.format === 'app') out.push(`It reviews the app ${b.appId}.`);
  else out.push(b.format === 'code' ? `${b.filename ? `${b.filename}:\n` : ''}${fenced(b.content ?? '', b.language)}` : String(b.content ?? ''));
  // The files it couldn’t take (#2219), which its draft may still name.
  if (it.skipped?.length) out.push(`Files it was sent and shows without:\n${lines(it.skipped.map(skippedLine))}`);
  // With its id, so the block's agent can resolve a thread its revision fixed (update_block's threads, #791).
  for (const th of b.threads ?? [])
    out.push(
      `Comments on ${commentAt(th)}${goneFrom(th)} (${th.status}, thread ${th.id}):${underLine(th)}\n${lines(th.comments.map((c) => `${commenter(c.author)}${c.edited ? ' (correcting their earlier comment in this thread)' : ''}: ${c.text}`))}`,
    );
  return out;
}

/** Where an outdated thread’s place is (#2213): the revision its text went from. @param {any} th */
const goneFrom = (th) => {
  if (!th.outdated) return '';
  // A line comment names its line’s text then, from the excerpt, which says which line it is; a quote already shows it.
  const was = typeof th.quote === 'string' ? '' : (th.outdated.excerpt.split('\n')[th.outdated.row ?? 0] ?? '');
  return ` of revision ${th.outdated.revision}, whose text is gone${was ? ` (it was “${cutText(was, 200)}”)` : ''}`;
};

/**
 * Who wrote a review comment, as an agent reads it: “The person”, never the page’s “You”, which reads as the agent.
 * @param {string} author
 */
const commenter = (author) => (author === PERSON ? 'The person' : authorName(author));
