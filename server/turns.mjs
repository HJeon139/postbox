// An agent with waiting entries starts a turn (designs/architecture/services.md, “Delivery and Turns, built as the
// inbox”, step 2): the root listens to entry.waiting with startFromEntries, which takes one thread’s entries and starts
// the turn through today’s deliver, until Turns starts a turn from entries and builds its input from them (step 3).
// Functions take the Runtime first, as waiting code does until Turns is a service.

import { SENDING, TURN_INPUT } from '../shared/limits.mjs';
import { aboutPeople, senderName } from '../shared/profile.mjs';
import { partEnd } from '../shared/text-parts.mjs';
import { lostEvent } from './app-entries.mjs';
import { stillArriving } from './arriving-uploads.mjs';
import { fromParent } from './child-parent.mjs';
import { newerElsewhere } from './newer-waiting.mjs';
import { reactedOnlyFrom, wroteOnlyTo } from './reply-back.mjs';
import { casesLine } from './review-cases-line.mjs';
import { fixLine } from './review-fix-line.mjs';
import { rereviewMessage } from './review-rereview.mjs';
import { sinceReview } from './review-since.mjs';
import { standsText } from './review-stands.mjs';
import { toEveryAgent } from './room-mentions.mjs';
import { threadRefs } from './send-message.mjs';
import { newId } from './store.mjs';
import { blockEvents, combineMessages, plainMessage } from './turn-batch.mjs';
import { entryLine, turnInput } from './turn-input.mjs';

/**
 * Takes the agent’s waiting entries of one thread for a new turn, and starts it. The turn’s id is chosen first, so the
 * take is stored with it before the turn starts, and it rides in the message (`turnId`), which a start held behind a
 * commit carries to the turn it starts later.
 * @param {any} rt @param {string} sessionId
 */
export function startFromEntries(rt, sessionId) {
  const turnId = newId('turn');
  const entries = rt.delivery.take(sessionId, turnId, TURN_INPUT.entries);
  if (!entries.length) return;
  // A plain batch is given turn-input.mjs’s text, built as the turn starts (inputOf); an entry with a message of its own
  // keeps it until Turns owns what reads it (#1427).
  // Postbox’s notices that ride a turn of its own (delivery.mjs), whatever starts it, go with its message, after it:
  // told by their entry’s source, since a command’s own message can be a notice (a summary’s request).
  const riding = plainBatch(entries) ? [] : entries.filter((e) => e.source === 'notice');
  const messages = given(
    rt,
    entries.filter((e) => !riding.includes(e)),
  );
  const lead1 = blockEvents(messages) ?? combineMessages(messages);
  const batch = withNotices(rt, lead1, riding);
  // Its plain parts stay with it (`messages`, `as`), for what reads the person’s words or who woke the agent.
  const retried = retryMarks(entries);
  const message = plainBatch(entries)
    ? {
        ...batch,
        kind: 'input',
        as: { kind: batch.kind, from: batch.from },
        messages: batch.messages ?? [batch],
        entries,
        turnId,
        fromEntries: true,
        ...retried,
      }
    : { ...batch, turnId, fromEntries: true, ...retried, ...(entries.some((e) => e.source === 'result') ? { ofResult: true } : {}) };
  const lead = leadOf(entries);
  const summarizeTo = summaryOf(rt, lead);
  rt.turnService.run(sessionId, message, { threadId: lead.threadId, ...(summarizeTo ? { summarizeTo } : {}) });
}

/**
 * A turn that takes entries the person’s Retry reopened is the retry (Turns’ retryEntries): marked so, with whom the
 * failed reply already woke, so it doesn’t wake them again (#485). Empty for any other turn. @param {any[]} entries
 */
export function retryMarks(entries) {
  const retried = entries.filter((e) => Array.isArray(e.woken));
  return retried.length ? { retry: true, woken: [...new Set(retried.flatMap((e) => e.woken))] } : {};
}

/** What a review’s turn says around its comments, at most. */
const REVIEW_WORDS = 800;

/**
 * The characters an entry takes of a turn’s budget, with the line that it went to every agent (Delivery’s sizeOf).
 * A review’s is given twice, as its values and as a line a comment, with what to do about it: this is the most that takes.
 * @param {import('./store.mjs').Store} store @returns {(e: any) => number}
 */
export const entrySize = (store) => (e) => {
  if (e.source === 'review' && e.message?.event) return 2 * JSON.stringify(e.message.event.values ?? {}).length + REVIEW_WORDS;
  const item = e.itemId ? store.pending.item(e.threadId, e.itemId) : null;
  return entryLine({ ...e, toAll: toEveryAgent(item) }, () => item?.text ?? null).length;
};

/** Sources a plain batch is made of: messages to read, and Postbox’s notices riding with them. */
const PLAIN = new Set(['person', 'mention', 'notice']);

/** Whether a turn’s entries are a plain batch. @param {any[]} entries */
const plainBatch = (entries) => entries.every((e) => PLAIN.has(e.source) && !e.message);

/**
 * The text of a plain batch’s turn (designs/rooms-at-scale.md, “What a turn is given”), as the turn starts, so its tail
 * is the room as it is then: its entries, each whole up to its ceiling; the room’s items since the agent’s last turn
 * that aren’t its entries, nor the person’s messages still waiting for it; and the files its messages carry, which the
 * backend places (formatMessage).
 * @param {any} rt @param {any} se @param {{ entries: any[], as: any }} message @param {string} where  the thread the turn speaks in
 */
export function inputOf(rt, se, { entries, as }, where) {
  // Where the turn is: its lead’s thread, not a notice’s riding from another. Each entry is read from its own.
  const threadId = leadOf(entries).threadId;
  const threadOf = new Map(entries.filter((e) => e.itemId).map((e) => [e.itemId, e.threadId]));
  const read = (/** @type {string} */ id) => readItem(rt, threadOf.get(id) ?? threadId, id);
  const waiting = rt.delivery.waiting(se.id);
  // Every entry is given in its own turn, so none is in a tail: the turn’s, and those still waiting, held back by the
  // budget or behind it, the person’s messages too.
  const exclude = [...entries, ...waiting].map((e) => e.itemId).filter(Boolean);
  // A topic or side thread’s own talk since the agent’s last turn there, as lines of the tail. First, so the room’s
  // tail after it doesn’t also name that thread as one with something new.
  const inThread = where !== se.threadId ? rt.memory.threadTail(se, where, exclude) : { lines: [], root: null };
  const room = rt.memory.turnTail(se, exclude);
  const thread = rt.store.pending.thread(threadId) ?? { id: threadId };
  const tail = [...room.tail, ...inThread.lines];
  const root = inThread.root ?? room.root;
  // A newer message from one of its senders waiting in another thread is named with its thread (#734).
  const notes = [...newerElsewhere(rt, se.id, threadId, entries), ...stillArriving(rt.store, waiting), ...room.notes];
  // The profiles people have saved, as they are now (#558), so an edit reaches a session that’s already running.
  const about = aboutPeople(Object.values(rt.s.people));
  // An entry’s item as written: who sent it, named when there is more than one person (#1742), and its files.
  const itemOf = (/** @type {any} */ e) => (e.itemId ? rt.store.pending.item(e.threadId, e.itemId) : null);
  const person = (/** @type {any} */ e) => senderName(rt.s.people, itemOf(e)?.personId);
  // Whom it was woken by only from turns that reacted to its reply and did no work (#1974).
  const reacted = reactedOnlyFrom(entries, (e) => itemOf(e)?.reactedOnly, se.handle);
  const wroteOnly = wroteOnlyTo(rt, se, where);
  const given = entries.map((e) => ({ ...e, toAll: toEveryAgent(itemOf(e)) }));
  const text = turnInput({ entries: given, thread, read, person, tail, notes, root, wroteOnly, reacted, about });
  const attachments = entries.flatMap((e) => itemOf(e)?.attachments ?? []);
  // The threads the person’s messages link to, each with how to read it (threadRefs, #121), ride with it.
  const links = entries.flatMap((e) => (e.source === 'person' && e.itemId ? threadRefs(rt, e.threadId, read(e.itemId) ?? '') : []));
  // Its plain parts stay on what was asked (`turn.asked`), where what reads them looks; the agent is given the text.
  return { kind: 'input', text, attachments, as, ...(links.length ? { context: links } : {}) };
}

/**
 * An entry’s item as its line reads it, or null when it’s gone: a failed reply says so first, since it may be cut off
 * (#485). @param {any} rt @param {string} threadId @param {string} id
 */
function readItem(rt, threadId, id) {
  const it = rt.store.pending.item(threadId, id);
  return it ? failedNote(it) + String(it.text ?? '') : null;
}

/**
 * What a reply that failed says first, wherever it’s given (#485): that it failed, why, and that it may be cut off;
 * empty for any other item. @param {any} it
 */
export function failedNote(it) {
  if (it?.status !== 'failed') return '';
  const why = String(it.error ?? '').trim();
  const said = why ? `: ${/[.!?]$/.test(why) ? why : `${why}.`}` : '.';
  return `(This reply failed before it finished${said} It may be cut off.)\n\n`;
}

/** The entry a turn is led by: the first that isn’t a notice riding with it from another thread. @param {any[]} entries */
const leadOf = (entries) => entries.find((e) => e.source !== 'notice') ?? entries[0];

/**
 * Where a summary request’s reply is posted: the parent of the thread it summarizes, which Summaries keeps (#1425).
 * Null for any other entry. @param {any} rt @param {any} e
 */
const summaryOf = (rt, e) => (e.message?.summary ? (rt.store.pending.thread(e.threadId)?.parentId ?? null) : null);

/**
 * A turn the queue or another caller starts in a thread takes the agent’s waiting entries there with what started it,
 * as one batch, as a queued wake used to join the person’s message (#733): the person’s message becomes part of the
 * inbox’s take when the queue releases it (designs/rooms-at-scale.md, “What an entry is”). Only a plain message folds:
 * a command, an answer or an event is a turn of its own, and one marked `entriesWait` keeps them behind it (takePending).
 * Returns the message the turn is given, with its id.
 * @param {any} rt @param {string} sessionId @param {string} threadId @param {any} message
 */
export function withEntries(rt, sessionId, threadId, message) {
  if (message.fromEntries || message.entriesWait || !(plainMessage(message) || message.messages)) return message;
  const turnId = typeof message.turnId === 'string' ? message.turnId : newId('turn');
  const entries = rt.delivery.take(sessionId, turnId, TURN_INPUT.entries, threadId);
  if (!entries.length) return message;
  return { ...combineMessages([message, ...given(rt, entries)]), turnId, ...retryMarks(entries) };
}

const count = (/** @type {number} */ n) => n.toLocaleString('en-US');

/**
 * A turn’s message with Postbox’s notices that ride it, given after what started it (formatMessage).
 * @param {any} rt @param {any} message @param {any[]} riding  the notices’ entries
 */
export const withNotices = (rt, message, riding) => (riding.length ? { ...message, notices: given(rt, riding).map((m) => m.text) } : message);

/** Taken entries as today’s deliver takes them. @param {any} rt @param {any[]} entries */
const given = (rt, entries) => entries.map((e) => messageOf(rt, e));

/**
 * Where a reviewed block stands as its turn starts (#716, #2221): withdrawn or dismissed since, it waits on no one; else
 * its state and whom it waits on, as review-stands.mjs says it.
 * @param {any} store @param {any} it  the block’s item, or null
 */
function blockNow(store, it) {
  if (!it) return {};
  return it.closed ? { closed: true } : { stands: standsText(store, it, it.handle) };
}

/**
 * One entry as today’s deliver takes it. A mention is its item as it is now, whole up to what one message may carry,
 * with what its failed reply said first (#485): the entry keeps no copy, so a reply settled before its turn wrote the
 * error reads it here. A review carries the event it was sent with; a notice is Postbox’s own words.
 * @param {any} rt @param {any} e
 */
export function messageOf(rt, e) {
  // A plain message carries its place, to sort in a batch; one with a turn of its own is given as it was sent.
  // An app’s event rides in memory; after a restart, its voice line is what’s left of it (app-entries.mjs).
  if (e.source === 'event') return rt.delivery.carriedFor(e.id) ?? lostEvent(rt, e);
  if (e.source === 'rereview' && e.message?.event)
    return rereviewMessage(rt.store.pending.item(e.threadId, e.itemId), rt.store.pending.session(e.sessionId)?.handle, e.message);
  if (e.source === 'review' && e.message?.event) {
    const it = e.itemId ? rt.store.pending.item(e.threadId, e.itemId) : null;
    return { ...e.message, event: { ...e.message.event, ...blockNow(rt.store, it), ...sinceReview(it, e.message.event) } };
  }
  // The person’s answer to a review that names its reviewers says where it stands too (#2221).
  if (e.source === 'answer' && e.message?.event && e.itemId) {
    const it = rt.store.pending.item(e.threadId, e.itemId);
    if (it?.required) return { ...e.message, event: { ...e.message.event, ...blockNow(rt.store, it) } };
  }
  if (e.message) return plainMessage(e.message) ? { ...e.message, at: e.at, seq: e.seq } : e.message;
  if (e.source === 'person') return personMessage(rt, e);
  if (!e.itemId) return { kind: 'notice', text: e.text, at: e.at, seq: e.seq };
  const it = rt.store.pending.item(e.threadId, e.itemId);
  const said = String(it?.text ?? '');
  // Cut as turn-input.mjs’s entryText cuts: at a whole character (#675), with the note copiedLine reads as a copy (#1370).
  const cut = () =>
    `${said.slice(0, partEnd(said, SENDING.message))}… (${count(SENDING.message)} of ${count(said.length)} characters; read_message { id: "${e.itemId}" } has the rest)`;
  const whole = said.length > SENDING.message ? cut() : said;
  const failed = failedNote(it);
  // Nothing replaces a waiting entry: the sender’s newer posts there are named, as entryLine names them, without the
  // sender’s handle, which a copy of the entry would wake (#1370).
  const since = e.postedSince.length ? `\n(The same sender posted since: ${e.postedSince.map((id) => `[${id}]`).join(', ')})` : '';
  const who = fromParent(rt, e);
  const text = failed + whole + since + fixLine(e) + casesLine(e);
  return { kind: 'agent', from: `@${e.from}`, text, toAll: toEveryAgent(it), itemId: e.itemId, at: e.at, seq: e.seq, ...who };
}

/**
 * The person’s message as today’s deliver takes it: their item as it is now, so an edit made while it waited is what
 * the agent reads, with the threads it links to (threadRefs). One kept without an item, held when Postbox shut down,
 * is its own text. That it went to every agent is beside their words, never in them: a permission check reads those as
 * what the person asked for (write-intent.mjs, requestOf).
 * @param {any} rt @param {any} e
 */
function personMessage(rt, e) {
  if (!e.itemId) return { kind: 'user', text: e.text, attachments: [], at: e.at, seq: e.seq };
  const it = rt.store.pending.item(e.threadId, e.itemId);
  const said = String(it?.text ?? '');
  const refs = threadRefs(rt, e.threadId, said);
  return {
    kind: 'user',
    text: said,
    toAll: toEveryAgent(it),
    attachments: it?.attachments ?? [],
    itemId: e.itemId,
    at: e.at,
    seq: e.seq,
    ...(refs.length ? { context: refs } : {}),
  };
}

/**
 * Whether a turn’s end, or a stopped turn’s exit, wakes the agent’s inbox before what waited on the turn and in its
 * thread’s queue (#733’s order, across the queue and the inbox): its oldest entry that can start a turn arrived before
 * every one of those messages. The person’s messages are entries since #1404, so what waits on a turn is mostly what
 * can’t fold into an entry’s turn (a notice, an event, a Send now).
 * @param {any} rt @param {any} se @param {{ pending: any[] }} turn
 */
export function entriesFirst(rt, se, turn) {
  const lead = rt.delivery.waiting(se.id).find((/** @type {any} */ e) => rt.delivery.canStart(e, se));
  if (!lead) return false;
  const before = (/** @type {any} */ a, /** @type {any} */ b) => (a.at ?? 0) < (b.at ?? 0) || ((a.at ?? 0) === (b.at ?? 0) && (a.seq ?? 0) < (b.seq ?? 0));
  const onTurn = turn.pending.flatMap((/** @type {any} */ p) => p.message.messages ?? [p.message]);
  return onTurn.every((m) => before(lead, m));
}
