// review_block (#133): an agent comments on another agent’s review block in its conversation, in the comment shape the
// person’s review uses (shared/review-comments.mjs). Each comment becomes an open thread on the draft, with the agent’s
// handle as its author, where the person’s comments go. The block’s agent hears them as an event, so it can revise and
// resolve them; a waiting block still waits on the person, who decides, while an answered review takes comments without
// reopening it and a closed one refuses (#716). A revision that leaves one of those threads out keeps
// it, following its line or quote into the new text, so a reviewer’s comment never vanishes from the draft: the block’s
// agent resolves it instead. One whose text is gone is outdated, never moved onto other text (#2213).

import { validateBlock } from '../shared/catalog.mjs';
import { ADDRESSED, commentErrors, hasLeft, MAX_COMMENTS, OUTDATED, quoteOf, startedBy, VERDICTS } from '../shared/review-comments.mjs';
import { excerptOf, splitLines } from '../shared/review-diff.mjs';
import { places } from '../shared/review-follow.mjs';
import { isRequired, spokenIn, withEntry } from '../shared/review-states.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { countWake, REVIEW_STOPPED } from './chain-stop.mjs';
import { ownedAuthors } from './review-authors.mjs';
import { finished, openedAgain, reopened, repliedIn } from './review-reopen.mjs';
import { notYet, SAY_WHAT, settle, settledText, taken } from './review-rereview.mjs';
import { standsText } from './review-stands.mjs';
import { settlePast } from './review-status.mjs';
import { nextTurn } from './review-turns.mjs';
import { SUMMARY_WAKES_NO_ONE } from './side-threads.mjs';

/**
 * review_block { blockId, revision?, comments?, verdict?, resolve?, reopen? } for the session’s turn.
 * @param {any} apps @param {string} sessionId @param {any} args
 * @returns {{ ok: boolean, message: string }}
 */
export function reviewBlock(apps, sessionId, args) {
  const se = apps.sessions.get(sessionId);
  // A summary for the conversation wakes no one (#225, #93): a review would wake the block’s agent, and post in the room.
  // Refused here as well as in agentWake, since its comments would be written before any wake.
  if (apps.running.turnOf(sessionId)?.summarizeTo) return no(SUMMARY_WAKES_NO_ONE);
  const asked = argsOf(args);
  if ('message' in asked) return asked;
  const { blockId, comments } = asked;
  const found = find(apps, se, blockId.trim());
  if ('message' in found) return found;
  const { it, where } = found;
  if (it.sessionId === sessionId) return no(`${it.block.id} is your own review block: add or answer its threads with update_block.`);
  // An answered review still takes a reviewer’s comments, under the person’s answer, without reopening it (#716): a
  // read of a design the person approved belongs on the block. A closed one, withdrawn or dismissed, doesn’t.
  if (it.closed) return no(`@${it.handle}’s ${it.block.id} is closed, so it takes no more comments. Say what you’d change in a message instead.`);
  const unread = staleReview(it, args.revision);
  if (unread) return no(unread);
  const problems = comments.flatMap((c, i) => [...commentErrors(c, `comments[${i}]`), ...placeError(it.block, c, i)]);
  if (problems.length) return no(`Nothing was added: ${problems.slice(0, 5).join(' ')}`);

  // A review stored before the author rule reads as its agent’s, as update_block reads it (#1208).
  const { threads: commented, added } = withComments(ownedAuthors(it).block, comments, se.handle);
  // Its own threads it settles at its re-review (#2216): an approval resolves those addressed, or it names them.
  const settled = settle(commented, se.handle, asked, it.block.content);
  if ('message' in settled) return settled;
  const { threads, resolved } = settled;
  const reopened = openedAgain(it.block.threads ?? [], threads, settled.reopened);
  const { verdict, message: nothing } = taken(it, se, {
    verdict: asked.verdict,
    says: added.length + resolved.length + reopened.length > 0,
    resolved,
    threads,
  });
  if (nothing) return no(nothing);
  const block = { ...it.block, threads };
  // Built from checked parts, but checked again as a whole: a block on screen is always one the catalog takes.
  const v = validateBlock(block, { imageOrigins: apps.config.imageOrigins });
  if (!v.ok) return no(`Nothing was added: ${v.errors.join(' ')}`);
  const spoke = spokeIn(threads, se.handle, { verdict, added, reopened });
  const reviews = withEntry(it, reviewOf(se, { verdict, revision: it.revision ?? 1, spoke }), resolved);
  // With nothing left for its author to answer, it would wait on no one: only a word says what to change (#2221).
  const left = threads.filter((t) => t.status !== 'resolved' && reviews.at(-1).awaits.includes(t.id));
  if (verdict === 'request_changes' && !left.length) return no(SAY_WHAT(it.handle));
  const owed = isRequired(it, se.personaId) ? {} : notYet(it, threads, se.handle, comments);
  const values = { ...(verdict ? { verdict } : {}), comments: added, ...(resolved.length ? { resolved } : {}), ...(reopened.length ? { reopened } : {}) };
  return record(apps, se, { it, where, patch: { block: v.block, reviews, ...owed }, values });
}

/**
 * Writes a review that was checked, wakes the block’s author with it, and asks whoever’s turn is next (#2221).
 * @param {any} apps @param {any} se  the reviewer’s session
 * @param {{ it: any, where: string, patch: any, values: any }} review  patch: what it writes, its entry the last of reviews; values: what its author hears
 */
function record(apps, se, { it, where, patch, values }) {
  // Counted before it’s written: past the cap its author isn’t woken, so it can be sent again (taken).
  if (countWake(apps, where) !== null) patch.reviews.at(-1).unheard = true;
  const { unheard } = patch.reviews.at(-1);
  const next = nextTurn(apps, where, { ...it, ...patch });
  apps.threads.patchItem(where, it.id, { ...patch, ...next.patch });
  settlePast(apps, { ...it, block: patch.block });
  const event = { blockId: it.block.id, revision: it.revision ?? 1, action: 'review', values, from: se.handle };
  const heard = unheard ? `${it.handle} wasn’t woken for them: ${REVIEW_STOPPED}` : tellAuthor(apps, se.id, { it, where, from: se.handle, event });
  apps.running.turnOf(se.id)?.reviewed.push({ itemId: it.id, revision: it.revision ?? 1 });
  next.ask();
  const stands = standsText(apps.store, apps.store.pending.item(where, it.id), se.handle);
  const did = settledText(values.resolved ?? [], values.reopened ?? []).join(' and ');
  return { ok: true, message: addedText(it, { n: values.comments.length, did, heard, stands }) };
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
 * A review as the block records it: who, its verdict and the revision it’s on, and the threads it spoke in. @param {any} se
 * @param {{ verdict?: string, revision: number, spoke: string[] }} r
 */
const reviewOf = (se, { verdict, revision, spoke }) => ({
  handle: se.handle,
  personaId: se.personaId,
  ...(verdict ? { verdict } : {}),
  revision,
  threads: spoke,
  at: Date.now(),
});

/** What the reviewer is told its review did. @param {any} it @param {{ n: number, did: string, heard: string, stands: string }} r */
const addedText = (it, { n, did, heard, stands }) =>
  `${n ? `Added ${n} comment${n === 1 ? '' : 's'} to` : 'Sent your review of'} @${it.handle}’s ${it.block.id} (revision ${it.revision ?? 1})${did ? `, and ${did}` : ''}. ${heard} ${stands}`;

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

/**
 * A review update keeps the threads review_block added that it leaves out, each following its text into the new one, or
 * outdated when it’s gone (#2213). The block’s agent resolves a reviewer’s thread; it can’t drop one, or change what
 * anyone said in it: a thread a reviewer or the person took part in that it sends back keeps its stored comments, takes
 * its status, and gains the update’s new comments after them, except any in another name; and Postbox alone places it
 * (placer), whoever started it, since a copy read before has a line that is another by now. So the caller validates the
 * result: kept threads can take it past the catalog’s limits.
 * @param {any} existing  the block item as it was @param {any} block  the update, validated
 * @param {Iterable<string>} [also]  other threads the update can’t drop: those the person set a status on, unread (#2215)
 */
export function keepReviewThreads(existing, block, also = []) {
  const theirs = new Set([...spokenIn(existing), ...also]);
  const stored = new Map((existing.block.threads ?? []).map((t) => [t.id, t]));
  if (!stored.size) return block;
  const placed = placer(existing, block);
  // Only in its agent’s name: ownComments told it of any other (#1143).
  const own = (c) => c.author === `@${existing.handle}`;
  const key = (c) => JSON.stringify([c.author, c.text]);
  const sent = (block.threads ?? []).map((t) => {
    const before = stored.get(t.id);
    if (!before) return t;
    // Its agent’s alone: its words and status are its own.
    if (!theirs.has(t.id)) {
      const replied = t.comments.length > before.comments.length;
      return { ...settledBy(placed(before), before, { status: t.status, replied, own: true, content: block.content }), comments: t.comments };
    }
    const said = new Map();
    for (const c of before.comments) said.set(key(c), (said.get(key(c)) ?? 0) + 1);
    const added = t.comments.filter((c) => {
      const n = said.get(key(c)) ?? 0;
      if (n) said.set(key(c), n - 1);
      return !n && own(c);
    });
    return {
      ...settledBy(placed(before), before, { status: t.status, replied: added.length > 0, own: own(before.comments[0]), content: block.content }),
      comments: [...before.comments, ...added],
    };
  });
  const ids = new Set(sent.map((t) => t.id));
  const left = [...stored.values()].filter((t) => theirs.has(t.id) && !ids.has(t.id)).map(placed);
  return { ...block, threads: [...sent, ...left] };
}

/**
 * A stored thread as its review’s agent’s update leaves it (designs/architecture/review-threads.md, “Reopening a finished
 * thread”). Its own is as it sends it, but once
 * settled only a reply opens it again. One someone else started it only addresses, for its starter or the person to
 * settle (#2216); once addressed or settled, only a reply from it opens it again, never a status, which a copy read
 * before sends back. One whose text went stays as it was then, until a reply reopens it.
 * @param {any} t  the thread, placed in the update’s text @param {any} before  as stored
 * @param {{ status: string, replied: boolean, own: boolean, content: string | undefined }} sent  what the update says of it;
 *   own: whether the agent started it
 */
function settledBy(t, before, { status, replied, own, content }) {
  const reopens = replied && finished(before);
  if (hasLeft(t) && !reopens) return t;
  const done = status === 'resolved' || status === ADDRESSED;
  const back = reopens ? reopened(t, content) : t;
  if (own) return { ...back, status: done || (before.status === 'resolved' && !replied) ? 'resolved' : 'open' };
  if (done && (reopens || before.status !== 'resolved')) return { ...back, status: ADDRESSED };
  return { ...back, status: replied ? 'open' : before.status };
}

/**
 * Where the update puts each stored thread: on its text in the new one (follow), or outdated. Unchanged text moves none.
 * A review that changes format has nothing of what its threads were on: an app’s parts, or a text’s lines.
 * @param {any} existing @param {any} block @returns {(t: any) => any}
 */
function placer(existing, block) {
  const from = existing.block.content;
  const revision = existing.revision ?? 1;
  if (from === block.content) return (t) => t;
  if (typeof from !== 'string') return (t) => (typeof t.line === 'number' ? t : goneAt(t, { revision, excerpt: t.anchor ?? '', row: 0 }));
  const { at } = typeof block.content === 'string' ? places(from, block.content) : { at: () => null };
  const was = splitLines(from);
  return (t) => follow(t, { at, was, revision });
}

/**
 * A thread moved from one text to the next (#2213), to the place a draft there goes to (places, review-follow.mjs). One
 * whose text is gone is outdated: it keeps its place on the revision it was on, with an excerpt of the text there, and
 * is never moved onto other text. Once outdated, it stays where it was.
 * @param {any} t @param {{ at: (t: any) => any, was: string[], revision: number }} texts  where the revision puts a
 *   comment, the old text’s lines, and its revision
 */
function follow(t, { at, was, revision }) {
  if (typeof t.line !== 'number' || t.outdated) return t;
  const place = at(t);
  if (place) return { ...t, ...place };
  return goneAt(t, { revision, ...excerptOf(was, t.line, t.endLine ?? t.line) });
}

/** A thread whose text is gone, with the record of it: outdated, unless it was settled. Once so, it stays. @param {any} t @param {any} outdated */
const goneAt = (t, outdated) => (t.outdated ? t : { ...t, status: t.status === 'resolved' ? t.status : OUTDATED, outdated });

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
 * @param {any} block @param {any[]} comments  checked by commentErrors and placeError @param {string} handle
 */
function withComments(block, comments, handle) {
  const author = `@${handle}`;
  const threads = [...(block.threads ?? [])];
  const added = [];
  const ids = new Set(threads.map((t) => t.id));
  for (const { text, threadId, ...anchor } of comments) {
    if (threadId !== undefined) {
      const k = threads.findIndex((t) => t.id === threadId);
      threads[k] = repliedIn(threads[k], { author, text }, block.content);
      added.push({ threadId, text });
      continue;
    }
    let n = threads.length + 1;
    while (ids.has(`${handle}-${n}`)) n++;
    const id = `${handle}-${n}`;
    ids.add(id);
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

/**
 * Why a comment doesn’t fit this block: a line it doesn’t have, a quote that isn’t the text there, an app review
 * without an anchor, a region on a review that isn’t of an app, or a thread it doesn’t have.
 * @param {any} b @param {any} c @param {number} i
 */
function placeError(b, c, i) {
  if (!c || typeof c !== 'object') return [];
  if (c.threadId !== undefined) return (b.threads ?? []).some((t) => t.id === c.threadId) ? [] : [`comments[${i}]: there’s no thread ${c.threadId} on it.`];
  if (b.format === 'app') return c.anchor === undefined ? [`comments[${i}]: an app review’s comment names a part of the app as anchor.`] : [];
  if (c.region !== undefined) return [`comments[${i}]: only a comment on an app marks a region; a ${b.format} review’s comment is on a line.`];
  const lines = splitLines(b.content);
  if (c.line === undefined) return [`comments[${i}]: a ${b.format} review’s comment is on a line.`];
  if (c.line > lines.length || (c.endLine ?? c.line) > lines.length) return [`comments[${i}]: the draft has ${lines.length} lines.`];
  if (c.quote === undefined) return [];
  const long = (n) => (lines[n - 1] ?? '').length;
  if (c.col > long(c.line) || c.endCol > long(c.endLine))
    return [`comments[${i}]: line ${c.col > long(c.line) ? c.line : c.endLine} has ${long(c.col > long(c.line) ? c.line : c.endLine)} characters.`];
  const there = quoteOf(lines, c);
  return there === c.quote
    ? []
    : [`comments[${i}]: its quote isn’t the text at those columns, which is “${cutText(there, 120)}”. Send the text as it is there.`];
}
