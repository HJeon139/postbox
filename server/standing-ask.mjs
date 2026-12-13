// What the person asked for, kept in front of an agent that a teammate woke (designs/architecture/walk-away-uat.md).
// Such a turn’s request is the teammate’s message, and “your task is this turn’s request” made that the whole task: the
// person’s own words were only in the agent’s earlier context, which a compaction drops, or were never given to an
// agent the person didn’t address. So the turn carries them, in the person’s words, as facts of the room, and so does a
// turn their “carry on” starts. A turn whose request says what they want has it already.
//
// The person may have a request open with each of several agents. A turn carries those it could be for: the agent’s own,
// and that of the teammate who started it. Where neither is known, as for an agent a third one brought in, it carries
// each agent’s. It never says one of several is everyone’s.

import { markedItemsOf } from '../shared/marked-items.mjs';
import { partEnd } from '../shared/text-parts.mjs';

/** The most of one request a turn carries: most are whole, and a long one’s start comes with the id that reads the rest. */
export const ASK_CHARS = 1_500;
/** The most of all of them together. */
const ALL_CHARS = 3_000;
/** A message shorter than this (“thanks”, “go on”) is given with the one before it to the same agent, which it’s about. */
const SHORT = 120;
/** The most messages a turn carries, and how many of the person’s newest it looks through for them. */
const MOST = 3;
const LOOKS = 20;

/** @typedef {{ id: string, text: string, to: string[] }} Said  one message of the person’s, and whom it was to */
/** @typedef {{ said: Said[], alone: boolean }} Asked  what a turn carries, and whether it’s all the person has open */

const NOTHING = Object.freeze({ said: [], alone: true });
const isShort = (/** @type {unknown} */ text) => typeof text === 'string' && text.length < SHORT;
const bare = (/** @type {unknown} */ handle) => String(handle ?? '').replace(/^@/, '');

/**
 * Who started a turn: the ids of the person’s messages it gives, the teammates whose messages or reviews it gives, and
 * whether it says what they want by itself: they acted on a block in it, or its words are there. @param {any} message
 * @returns {{ ids: Set<string>, from: string[], says: boolean }}
 */
function startedBy(message) {
  const parts = message?.entries ?? message?.messages ?? (message ? [message] : []);
  const ids = new Set();
  const from = [];
  let says = false;
  for (const p of parts) {
    const event = p.message?.event ?? p.event;
    // A review and a re-review are a teammate’s; an event with no sender is the person’s act on a block.
    const sender = bare(event ? event.from : p.from);
    if (p.kind === 'user' || (sender === 'you' && p.source === 'person')) {
      ids.add(p.itemId);
      if (typeof p.text === 'string' && !isShort(p.text)) says = true;
    } else if (sender === 'you' || (event && !sender)) says = true;
    else if (sender) from.push(sender);
  }
  return { ids, from, says };
}

/**
 * The person’s newest messages where the turn runs, oldest first: in a topic thread, those there, and its
 * conversation’s before them only when nothing there says what they want. @param {any} rt @param {string} threadId
 * @returns {Said[]}
 */
function saidIn(rt, threadId) {
  /** @type {Said[]} */
  let said = [];
  for (const id of rt.threads.lineage(threadId)) {
    const here = markedItemsOf(rt.store.items(id), 'said').slice(-LOOKS);
    said = [...here.map((/** @type {any} */ it) => ({ id: it.id, text: String(it.text), to: it.to ?? [] })), ...said];
    if (here.some((/** @type {any} */ it) => !isShort(it.text))) break;
  }
  return said;
}

/** What the person has open with one agent: their newest request to it, and what they’ve said to it since. @param {Said[]} said @param {string} handle */
function openWith(said, handle) {
  const theirs = said.filter((m) => !m.to.length || m.to.includes(handle));
  const from = theirs.findLastIndex((m) => !isShort(m.text));
  return from < 0 ? [] : theirs.slice(from);
}

/**
 * What the person asked for, for a turn whose own request doesn’t say it. It reads the newest of an index of their
 * messages, so its cost doesn’t grow with the room.
 * @param {any} rt @param {any} turn @param {string} handle  the turn’s agent @returns {Asked}
 */
export function askedFor(rt, turn, handle) {
  const { ids, from, says } = startedBy(turn.asked?.message);
  if (says) return NOTHING;
  const said = saidIn(rt, turn.threadId);
  if (said.some((m) => ids.has(m.id) && !isShort(m.text))) return NOTHING;
  const everyone = [...new Set(said.flatMap((m) => m.to))];
  const open = new Map(everyone.map((h) => [h, openWith(said, h)]));
  const mine = openWith(said, handle);
  const theirs = from.map((h) => openWith(said, h));
  // A teammate the person never addressed works on someone’s request, and which isn’t recorded; so does this agent, woken
  // by nobody’s message.
  const unknown = theirs.some((asks) => !asks.length) || (!from.length && !mine.length);
  const picked = new Set([...mine, ...theirs.flat(), ...(unknown ? [...open.values()].flat() : [])]);
  const requests = new Set([...open.values(), mine].flatMap((asks) => asks.filter((m) => !isShort(m.text))));
  // Requests before what was said since, when there’s no room for both.
  const kept = new Set([...picked].sort((a, b) => Number(isShort(a.text)) - Number(isShort(b.text))).slice(0, MOST));
  return { said: said.filter((m) => kept.has(m) && !ids.has(m.id)), alone: requests.size <= 1 };
}

/** One message as the turn gives it. @param {Said} m @param {number} most */
function line({ id, text, to }, most) {
  const words = text.length > most ? `${text.slice(0, partEnd(text, most))}… (read_message { id: "${id}" } has the rest)` : text;
  return `[${id}] To ${to.length ? to.join(' and ') : 'the room'}: ${words}`;
}

const ONE = 'That’s what everyone’s work here is for, and it stays so until it’s done, however many agents raise something else.';
const SEVERAL =
  'The person has more than one request open. Each is for the agents it’s to, and for those they bring in: a teammate’s message is about theirs, unless it answers something you asked for yours. The one this turn is for stays so until it’s done, however many agents raise something else, and the others aren’t yours to drop or to take over.';

/** The section a turn’s facts carry, or nothing. @param {Asked} [asked] */
export function askedText({ said, alone } = NOTHING) {
  if (!said.length) return '';
  const most = Math.min(ASK_CHARS, Math.floor(ALL_CHARS / said.length));
  return `## What the person asked for

${said.map((m) => line(m, most)).join('\n\n')}

${alone ? ONE : SEVERAL} Before you start or ask for work, check which part of it that serves. What serves none of it, however real, goes in the report in a line. Whoever leads checks each part is done before the last report.`;
}
