// A review as an agent reads it, in its history, read_conversation and read_message (#153, #179): its revision and where it
// stands, its draft, and its comments by thread. One whose comments are in its journal has here the first page of them;
// read_message reads it a page at a time (review-read.mjs).

import { authorName, commentAt, PERSON, underLine } from '../shared/review-comments.mjs';
import { lastByHandle, standing, standOf } from '../shared/review-states.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { fenced } from './helpers.mjs';
import { skippedLine } from './review-skips.mjs';
import { standsText } from './review-stands.mjs';

const count = (/** @type {number} */ n) => n.toLocaleString('en-US');
const lines = (/** @type {string[]} */ xs) => xs.map((x) => `- ${x}`).join('\n');

/**
 * Its parts, in order. It starts with its revision, which a verdict names, and where it stands (#2221).
 * @param {any} store @param {any} it  the review’s item @param {string} [to]  the handle whose point of view it’s from
 * @param {string} [reader]  the handle of the agent reading it, which a read tool gives alone @returns {string[]}
 */
export function reviewText(store, it, to, reader = to) {
  const b = it.block;
  /** @type {string[]} */
  const out = [];
  out.push(`Revision ${it.revision ?? 1}.${it.closed ? '' : ` ${standsText(store, it, to)}`}`);
  out.push(verdictTool(it, reader));
  if (b.format === 'app') out.push(`It reviews the app ${b.appId}.`);
  else out.push(b.format === 'code' ? `${b.filename ? `${b.filename}:\n` : ''}${fenced(b.content ?? '', b.language)}` : String(b.content ?? ''));
  // The files it couldn’t take (#2219), which its draft may still name.
  if (it.skipped?.length) out.push(`Files it was sent and shows without:\n${lines(it.skipped.map(skippedLine))}`);
  // With its id, so the block's agent can resolve a thread its revision fixed (update_block's threads, #791).
  for (const th of b.threads ?? it.review?.first ?? []) out.push(threadText(th));
  out.push(restOfReview(it));
  return out;
}

/**
 * The tool that records a verdict, for an agent that could still give one: one the person asks in a message gets no ask
 * from Postbox, which names it to a required reviewer (giveVerdict in review-rereview.mjs). @param {any} it @param {string} [reader]  its handle
 */
function verdictTool(it, reader) {
  if (!reader || it.handle === reader || standOf(it).waits === null || standing(it, lastByHandle(it, reader)?.personaId)) return '';
  return `If you’re asked to review it, give your verdict with review_block { blockId: "${it.id}", revision: ${it.revision ?? 1}, verdict }: a reply alone records none.`;
}

/** A thread, as an agent reads it: where it is, its state and id, and who said what. @param {any} th */
export const threadText = (th) => `Comments on ${commentAt(th)}${goneFrom(th)} (${th.status}, thread ${th.id}):${underLine(th)}\n${lines(saidIn(th))}`;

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

/** A thread’s comments, a line each; of one with only some here, how many are between them. @param {any} th @returns {string[]} */
function saidIn(th) {
  /** @type {[number, any][]} */
  const said = th.said ?? [...th.comments.entries()];
  return said.flatMap(([i, c], k) => {
    const between = k ? i - said[k - 1][0] - 1 : 0;
    const line = `${commenter(c.author)}${c.edited ? ' (correcting their earlier comment in this thread)' : ''}: ${c.text}`;
    return [...(between ? [`(${count(between)} more ${between === 1 ? 'comment' : 'comments'})`] : []), line];
  });
}

/**
 * What of a review its item doesn’t have, whose comments are in its journal: read_message has them all, which an agent
 * on a host gets with Postbox connected. @param {any} it  a review’s item
 */
function restOfReview({ id, block, review }) {
  if (!review) return '';
  const { comments, open, addressed, resolved, outdated } = review.counts;
  const lost = review.lost
    ? ` ${count(review.lost)} ${review.lost === 1 ? 'entry' : 'entries'} of its comments couldn’t be read: their file was damaged or cut short.`
    : '';
  if (block.threads || !comments) return lost.trim();
  const here = review.first.reduce((/** @type {number} */ n, /** @type {any} */ t) => n + t.said.length, 0);
  if (here === comments) return lost.trim();
  const threads = open + addressed + resolved + outdated;
  const all = `${count(comments)} ${comments === 1 ? 'comment' : 'comments'} in ${count(threads)} ${threads === 1 ? 'thread' : 'threads'}`;
  return `It has ${all}; read_message { id: "${id}" } reads ${comments === 1 ? 'it' : 'them'} a page at a time while Postbox is connected.${lost}`;
}
