// review_block (#133): an agent comments on another agent’s review block in its conversation, in the comment shape the
// person’s review uses (shared/review-comments.mjs). Each comment becomes an open thread on the draft, with the agent’s
// handle as its author, where the person’s comments go. The block’s agent hears them as an event, so it can revise and
// resolve them; a waiting block still waits on the person, who decides, while an answered review takes comments without
// reopening it and a closed one refuses (#716). The block’s agent
// answers and resolves them with update_block (review-update.mjs), and can’t take one away.

import { validateBlock } from '../shared/catalog.mjs';
import { commentErrors, MAX_COMMENTS, startedBy, VERDICTS } from '../shared/review-comments.mjs';
import { withEntry } from '../shared/review-states.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { actedAsAuthor } from './block-changes.mjs';
import { changeReview, TURN_STOPPED } from './review-change.mjs';
import { picturePlacer, placedText } from './review-picture-place.mjs';
import { placeError } from './review-place.mjs';
import { openedAgain, repliedIn } from './review-reopen.mjs';
import { SAY_WHAT, settle, settledText, taken } from './review-rereview.mjs';
import { standsText } from './review-stands.mjs';
import { settlePast } from './review-status.mjs';
import { nextTurn } from './review-turns.mjs';
import { regionTaken, withWords } from './review-working.mjs';
import { SUMMARY_WAKES_NO_ONE } from './side-threads.mjs';

/**
 * review_block { blockId, revision?, comments?, verdict?, resolve?, reopen? } for the session’s turn. pictures: whether
 * the reviewer had received the review’s pictures (review-picture-verdict.mjs), kept with a verdict (#2581).
 * @param {any} apps @param {string} sessionId @param {any} args @param {Pictures} [pictures]
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function reviewBlock(apps, sessionId, args, pictures) {
  const se = apps.sessions.get(sessionId);
  // A summary for the conversation wakes no one (#225, #93): a review would wake the block’s agent, and post in the room.
  // Refused here as well as in agentWake, since its comments would be written before any wake.
  const turn = apps.running.turnOf(sessionId);
  if (turn?.summarizeTo) return no(SUMMARY_WAKES_NO_ONE);
  const asked = argsOf(args);
  if ('message' in asked) return asked;
  const found = find(apps, se, asked.blockId.trim());
  if ('message' in found) return found;
  const { where } = found;
  const names = [...asked.comments.map((/** @type {any} */ c) => c?.threadId), ...asked.resolve, ...asked.reopen];
  const may = () => (turn?.abort?.signal.aborted ? no(TURN_STOPPED) : null);
  return changeReview(apps, where, found.it.id, { names, may }, (it, rest) =>
    reviewed(apps, se, { it, rest, where, pictures }, { ...asked, revision: args.revision }),
  ).catch((e) => no(`${e.message} If it goes on, say what you’d change in a message instead.`));
}

/** @typedef {(se: any, it: any) => 'received' | 'files-given' | 'not-received' | 'none'} Pictures */

/**
 * Why comments don’t fit a review, each in a sentence. @param {any} block @param {any[]} comments
 * @param {import('./review-working.mjs').Rest} rest @param {(c: any) => number[]} shownOn  the lines that show the picture one names (picturePlacer)
 */
const problemsIn = (block, comments, rest, shownOn) => [
  ...comments.flatMap((c, i) => [...commentErrors(c, `comments[${i}]`), ...placeError(block, c, i, undefined, shownOn(c))]),
  ...comments.flatMap((c, i) => (regionTaken(c, rest) ? [`comments[${i}]: “${c.anchor}” is another comment’s region; give this one the next number.`] : [])),
];

/**
 * What a review does to the threads it’s in, or why it’s refused. @param {any} apps @param {any} se  the reviewer’s session
 * @param {{ it: any, rest: import('./review-working.mjs').Rest, where: string, pictures?: Pictures }} at
 * @param {{ comments: any[], verdict?: string, resolve: string[], reopen: string[], revision: unknown }} asked
 * @returns {import('./review-change.mjs').Did}
 */
function reviewed(apps, se, { it, rest, where, pictures: receipt }, asked) {
  const placer = picturePlacer(it);
  const comments = asked.comments.map(placer.placed);
  const refuse = (/** @type {string} */ message) => ({ says: no(message) });
  if (it.sessionId === se.id) return refuse(`${it.block.id} is your own review block: add or answer its threads with update_block.`);
  // A temporary agent that updated it as its author is its author too (#2417), and an author doesn’t review its own.
  if (actedAsAuthor(it, se.personaId))
    return refuse(`You updated ${it.block.id} as @${it.handle}, its author, so you can’t also review it. Say in your result what you’d change.`);
  // An answered review still takes a reviewer’s comments, under the person’s answer, without reopening it (#716): a
  // read of a design the person approved belongs on the block. A closed one, withdrawn or dismissed, doesn’t.
  if (it.closed) return refuse(`@${it.handle}’s ${it.block.id} is closed, so it takes no more comments. Say what you’d change in a message instead.`);
  const unread = staleReview(it, asked.revision);
  if (unread) return refuse(unread);
  const problems = problemsIn(it.block, comments, rest, placer.shownOn);
  // An agent told only what was wrong with its comment took its verdict as given.
  const unsaved = asked.verdict ? ' Your verdict wasn’t saved either: send it again with the rest.' : '';
  if (problems.length) return refuse(`Nothing was added: ${problems.slice(0, 5).join(' ')}${unsaved}`);

  const { threads: commented, added } = withComments(it.block, comments, se.handle, rest);
  // Its own threads it settles at its re-review (#2216): an approval resolves those addressed, or it names them.
  const settled = settle(commented, se.handle, asked, it.block.content);
  if ('message' in settled) return { says: settled };
  const { threads, resolved } = settled;
  const reopened = openedAgain(it.block.threads ?? [], threads, settled.reopened);
  const { verdict, message: nothing } = taken(it, se, {
    verdict: asked.verdict,
    says: added.length + resolved.length + reopened.length > 0,
    resolved,
    threads,
  });
  if (nothing) return refuse(nothing);
  // Built from checked parts, but checked again: a block on screen is always one the catalog takes.
  const v = validateBlock({ ...it.block, threads: withWords(threads) }, { imageOrigins: apps.config.imageOrigins });
  const errors = v.ok ? [] : v.errors;
  if (errors.length) return refuse(`Nothing was added: ${errors.join(' ')}${unsaved}`);
  const spoke = spokeIn(threads, se.handle, { verdict, added, reopened });
  // Whether its reviewer had the review’s pictures at this revision goes with a verdict, said and never refused (#2581).
  const pictures = verdict ? receipt?.(se, it) : undefined;
  const reviews = withEntry(it, reviewOf(se, { verdict, revision: it.revision ?? 1, spoke, pictures }), resolved);
  // With nothing left for its author to answer, it would wait on no one: only a word says what to change (#2221).
  const left = threads.filter((t) => t.status !== 'resolved' && reviews.at(-1).awaits.includes(t.id));
  if (verdict === 'request_changes' && !left.length) return refuse(SAY_WHAT(it.handle));
  const values = {
    ...(verdict ? { verdict } : {}),
    ...(pictures ? { pictures } : {}),
    comments: added,
    ...(resolved.length ? { resolved } : {}),
    ...(reopened.length ? { reopened } : {}),
  };
  const patch = { block: { ...it.block, threads }, reviews };
  return { threads, write: (put) => record(apps, se, { it, where, patch, values, placed: placedText(asked.comments, comments), put }) };
}

/**
 * Writes a review that was checked, wakes the block’s author with it, and asks whoever’s turn is next (#2221).
 * @param {any} apps @param {any} se  the reviewer’s session
 * @param {{ it: any, where: string, patch: any, values: any, placed: string, put: import('./review-change.mjs').Put }} review  patch: what it writes, its entry the last of reviews; values: what its author hears
 */
function record(apps, se, { it, where, patch, values, placed, put }) {
  const next = nextTurn(apps, where, { ...it, ...patch });
  put({ ...patch, ...next.patch });
  settlePast(apps, { ...it, block: patch.block });
  const event = { blockId: it.block.id, revision: it.revision ?? 1, action: 'review', values, from: se.handle };
  const heard = tellAuthor(apps, se.id, { it, where, from: se.handle, event });
  apps.running.turnOf(se.id)?.reviewed.push({ itemId: it.id, revision: it.revision ?? 1 });
  next.ask();
  const stands = standsText(apps.store, apps.store.pending.item(where, it.id), se.handle);
  const did = settledText(values.resolved ?? [], values.reopened ?? []).join(' and ');
  return { ok: true, message: addedText(it, { n: values.comments.length, did: `${did ? `, and ${did}` : ''}.${placed}`, heard, stands }) };
}

/**
 * Why a review isn’t of the text its reviewer read, or null: a verdict lands on the revision it names, and never on one
 * revised since (#2221, designs/review-state.md, “A verdict for the revision it read”). Left out, it passes on the first
 * alone. @param {any} it @param {unknown} given
 */
function staleReview(it, given) {
  const { id } = it.block;
  const now = it.revision ?? 1;
  if (given === now || (given === undefined && now === 1)) return null;
  if (given !== undefined && !Number.isInteger(given)) return `Nothing was added: revision is a number, such as revision: ${now}.`;
  if (given === undefined)
    return `Nothing was added: ${id} is at revision ${now}. Send your review again with the revision you read; if that isn’t ${now}, read it first.`;
  if (typeof given === 'number' && given < now)
    return `Nothing was added: ${it.handle} revised ${id} to revision ${now}, and you reviewed revision ${given}. Read it with read_message { id: "${it.id}" }, then send your review with revision: ${now}.`;
  return `Nothing was added: ${id} is at revision ${now}, so there’s no revision ${cutText(String(given), 20)}. read_message gives its revision; an app’s version is another number.`;
}

/**
 * The threads a review is in: those it wrote in or opened again; or, for a request for changes with no words, the
 * reviewer’s own open ones, which are what let it go without (sendOf). @param {any[]} threads  as the review leaves them
 * @param {string} handle @param {{ verdict?: string, added: any[], reopened: string[] }} review
 */
function spokeIn(threads, handle, { verdict, added, reopened }) {
  const ids = [...new Set([...added.map((c) => c.threadId), ...reopened])];
  if (ids.length || verdict !== 'request_changes') return ids;
  return threads.filter((t) => t.status === 'open' && startedBy(t, handle)).map((t) => t.id);
}

/**
 * A review as the block records it: who, its verdict and the revision it’s on, whether its reviewer had received the
 * review’s pictures at that revision (pictures, with a verdict only), and the threads it spoke in. @param {any} se
 * @param {{ verdict?: string, revision: number, spoke: string[], pictures?: string }} r
 */
const reviewOf = (se, { verdict, revision, spoke, pictures }) => ({
  handle: se.handle,
  personaId: se.personaId,
  ...(verdict ? { verdict } : {}),
  ...(pictures ? { pictures } : {}),
  revision,
  threads: spoke,
  at: Date.now(),
});

/** What the reviewer is told its review did; did: the rest of its first sentence, and where its comments were placed. @param {any} it @param {{ n: number, did: string, heard: string, stands: string }} r */
const addedText = (it, { n, did, heard, stands }) =>
  `${n ? `Added ${n} comment${n === 1 ? '' : 's'} to` : 'Sent your review of'} @${it.handle}’s ${it.block.id} (revision ${it.revision ?? 1})${did} ${heard} ${stands}`;

/**
 * The review as an entry in the block’s author’s inbox, and what the reviewer is told of it. Every review keeps its
 * wake, an approval included (the person’s ruling of 13 November 2026, kept on 10 December 2026, #2216).
 * @param {any} apps @param {string} sessionId  the reviewer’s @param {{ it: any, where: string, from: string, event: any }} r
 */
function tellAuthor(apps, sessionId, { it, where, from, event }) {
  let heard = `@${it.handle} hears ${event.values.comments.length ? 'them' : 'it'} now, and can revise.`;
  try {
    // A review is the one entry an agent makes without an @-mention: its block’s author’s, pointing at the block. Until
    // Turns builds a turn’s input from entries, the entry carries the event its turn is given.
    const entry = { sessionId: it.sessionId, threadId: where, source: 'review', itemId: it.id, from };
    apps.delivery.send({ ...entry, message: { kind: 'event', event } });
    // The review hands off to the block’s author, so the turn’s reply doesn’t go back to it as well (reply-back.mjs, #1518).
    const turn = apps.running.turnOf(sessionId);
    if (turn) turn.named = true;
  } catch (e) {
    heard = `@${it.handle} didn’t hear them: ${e.message}`;
  }
  return heard;
}

const no = (message) => ({ ok: false, message });

/**
 * review_block’s arguments, checked: a block, and at least one of comments (up to MAX_COMMENTS), a verdict, or threads
 * of its own to resolve or reopen (#2216). @param {any} args
 */
function argsOf(args) {
  const { blockId, comments = [], verdict, resolve = [], reopen = [] } = args && typeof args === 'object' ? args : {};
  if (typeof blockId !== 'string' || !blockId.trim()) return no('blockId names the review block: its id, or its item id.');
  if (verdict !== undefined && !VERDICTS.includes(verdict)) return no('verdict is “comment”, “approve” or “request_changes”, or left out.');
  if (!Array.isArray(comments) || comments.length > MAX_COMMENTS)
    return no(`comments is a list of up to ${MAX_COMMENTS} comments, such as [{ line: 12, text: "…" }].`);
  for (const [k, ids] of Object.entries({ resolve, reopen }))
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) return no(`${k} is a list of thread ids, such as ["critic-1"].`);
  const both = resolve.find((/** @type {string} */ id) => reopen.includes(id));
  if (both) return no(`Nothing was added: ${both} is in both resolve and reopen. Name it in one.`);
  if (!comments.length && verdict === undefined && !resolve.length && !reopen.length)
    return no('A review gives comments, a verdict, or threads of yours to resolve or reopen.');
  return { blockId, comments, verdict, resolve, reopen };
}

/**
 * A block’s threads with an agent’s comments added: each a thread of its own, named for the agent, or a reply in the
 * thread it names, which reopens a finished one (review-reopen.mjs). added is each comment with the thread it’s in, as the block’s agent hears it.
 * @param {any} block @param {any[]} comments  checked by commentErrors and placeError @param {string} handle @param {import('./review-working.mjs').Rest} rest
 */
function withComments(block, comments, handle, rest) {
  const author = `@${handle}`;
  const threads = [...(block.threads ?? [])];
  const added = [];
  let n = rest.threads;
  for (const { text, threadId, ...anchor } of comments) {
    if (threadId !== undefined) {
      const k = threads.findIndex((t) => t.id === threadId);
      threads[k] = repliedIn(threads[k], { author, text }, block.content);
      added.push({ threadId, text });
      continue;
    }
    n++;
    while (rest.has(`${handle}-${n}`)) n++;
    const id = `${handle}-${n}`;
    threads.push({ id, status: 'open', ...anchor, comments: [{ author, text }] });
    added.push({ ...anchor, text, threadId: id });
  }
  return { threads, added };
}

/**
 * The review block blockId names in the session’s conversation: by its id, or its item’s.
 * @param {any} apps @param {any} se @param {string} key
 */
function find(apps, se, key) {
  // As written, held writes included: review_block writes the block’s threads, so an author’s in-place reply held
  // behind a commit stays (#2214).
  const all = apps.threads
    .conversationThreads(se.threadId)
    .flatMap((where) => apps.store.pending.items(where).map((it) => ({ it, where })))
    .filter(({ it }) => it.kind === 'block' && it.valid && it.block.type === 'review' && (it.id === key || it.block.id === key));
  if (!all.length) return no(`There’s no review block “${cutText(key, 80)}” in this conversation. read_conversation shows each block with its id.`);
  if (all.length > 1)
    return no(`More than one review block is called “${key}”: ${all.map(({ it }) => `@${it.handle}’s is ${it.id}`).join(', ')}. Name one by that id.`);
  return all[0];
}
