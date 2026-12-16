// What the person has said, kept in front of every agent in every turn (designs/architecture/walk-away-uat.md). An
// agent’s own memory of it goes at a compaction, and one that was never addressed, or joined late, never had it.
//
// It’s a list, with nothing worked out: which message is the request, whom it’s for and whether a newer one replaces it
// are the agent’s to judge. Postbox used to judge them, by length, recency and whom each was to. A later message then
// took the goal’s place in every turn after it, and a turn the person started carried nothing from before (#2310).
//
// Each says whether the agents it’s to have answered it: they were given it, in a turn that ended. Without that, an agent
// asked its teammates about requests they had answered long ago (tried live, 15 December 2026).
//
// The newest are whole, as many as fit. Each before them is a line, cut and never reworded, with the id that reads the
// rest. What the turn gives anyway, the person’s messages that started it, isn’t given twice.

import { markedItemsOf } from '../shared/marked-items.mjs';
import { partEnd } from '../shared/text-parts.mjs';

/** The most of one message a turn carries whole. */
export const ASK_CHARS = 1_500;
/** The most of all the whole ones together, and of all the lines. Both together are about 1,000 tokens. */
const WHOLE_CHARS = 2_000;
const LINES_CHARS = 2_000;
/** How much of an older message its line has. */
const LINE = 100;

/** @typedef {{ id: string, text: string, to: string[], answered?: boolean }} Said  one message of the person’s, whom it was to, and whether they’ve answered */
/** @typedef {{ said: Said[], left: number }} Asked  the messages a turn carries, oldest first, and how many came before them */

const NOTHING = Object.freeze({ said: [], left: 0 });

/** The ids of the person’s messages a turn gives by itself. @param {any} message @returns {Set<string>} */
const givenBy = (message) =>
  new Set((message?.entries ?? message?.messages ?? (message ? [message] : [])).map((/** @type {any} */ p) => p.itemId).filter(Boolean));

/** How far past a message its entry may be: others come in the same moment, or while its files arrive. */
const NEAR = 20;

/**
 * An agent’s own entry for a message, found by when it came, as an inbox is in that order: so it costs the same however
 * long the room. @param {any[]} inbox @param {any} it @returns {any}
 */
function entryOf(inbox, it) {
  let from = 0;
  for (let to = inbox.length; from < to; ) {
    const mid = (from + to) >> 1;
    if (inbox[mid].at < it.at) from = mid + 1;
    else to = mid;
  }
  for (let i = from; i < Math.min(from + NEAR, inbox.length); i++) if (inbox[i].itemId === it.id) return inbox[i];
  return undefined;
}

/**
 * Whether every agent a message is to has answered it: each is still here, and was given it in a turn that ended well.
 * Anything else leaves the word off, since a job marked answered is one the others are told not to do: an agent that
 * left, one never given it, or one whose turn on it failed. @param {any} rt @param {any[]} here  the sessions @param {any} it
 */
const answered = (rt, here, it) =>
  Boolean(it.to?.length) &&
  it.to.every((/** @type {string} */ handle) => {
    const se = here.find((s) => s.handle === handle && !s.retiredFork);
    const e = se && entryOf(rt.delivery.inbox(se.id), it);
    return e?.state === 'delivered' && !(se.state === 'failed' && se.lastTurnId === e.takenBy);
  });

/** The most messages that could fit, were each the shortest line. */
const MOST = Math.ceil((WHOLE_CHARS + LINES_CHARS) / 20);

/**
 * The person’s messages where the turn runs, its conversation’s before a topic thread’s own. It reads only the newest of
 * an index of them, so its cost doesn’t grow with the room. @param {any} rt @param {any} turn @returns {Asked}
 */
export function askedFor(rt, turn) {
  const given = givenBy(turn.asked?.message);
  let left = 0;
  const said = rt.threads.lineage(turn.threadId).map((/** @type {string} */ id) => {
    const here = markedItemsOf(rt.store.items(id), 'said');
    left += Math.max(0, here.length - MOST);
    return here.slice(-MOST);
  });
  const list = said
    .reverse()
    .flat()
    .filter((/** @type {any} */ it) => !given.has(it.id));
  const here = list.length ? rt.sessions.in(rt.threads.lineage(turn.threadId).at(-1)) : [];
  return {
    said: list.map((/** @type {any} */ it) => ({ id: it.id, text: String(it.text), to: it.to ?? [], answered: answered(rt, here, it) })),
    left,
  };
}

/** One message as the turn gives it, whole up to `most`. @param {Said} m @param {number} most @param {string} rest */
function line({ id, text, to, answered }, most, rest) {
  const words = text.length > most ? `${text.slice(0, partEnd(text, most))}…${rest}` : text;
  return `[${id}] To ${to.length ? to.join(' and ') : 'the room'}${answered ? ', answered' : ''}: ${words}`;
}

const oneLine = (/** @type {string} */ text) => text.replace(/\s+/g, ' ').trim();

/**
 * The messages as the turn gives them, newest first until each budget is full: whole ones, then lines. Once one doesn’t
 * fit whole, none before it is whole, so the list reads in one order. @param {Asked} asked
 */
function fitted({ said, left }) {
  /** @type {string[]} */
  const whole = [];
  /** @type {string[]} */
  const lines = [];
  let room = WHOLE_CHARS;
  let i = said.length - 1;
  for (; i >= 0; i--) {
    const text = line(said[i], ASK_CHARS, ` (read_message { id: "${said[i].id}" } has the rest)`);
    if (text.length > room) break;
    room -= text.length;
    whole.unshift(text);
  }
  room = LINES_CHARS;
  for (; i >= 0; i--) {
    const text = line({ ...said[i], text: oneLine(said[i].text) }, LINE, '');
    if (text.length > room) break;
    room -= text.length;
    lines.unshift(text);
  }
  return { whole, lines, before: left + i + 1 };
}

/** The section a turn’s facts carry, or nothing. @param {Asked} [asked] */
export function askedText(asked = NOTHING) {
  if (!asked.said.length) return '';
  const { whole, lines, before } = fitted(asked);
  const earlier = before ? `${before} earlier ${before === 1 ? 'one isn’t' : 'ones aren’t'} listed: search_conversation finds one by its words.` : '';
  const cut = lines.length ? `Cut to their start; read_message { id } has the rest:\n${lines.join('\n')}` : '';
  return `## What the person has said here

Oldest first. “Answered” means the agent it’s to has replied, so a question is closed, but a job or a rule holds until it’s done or a later message changes it, however many agents raise something else. Where two disagree, the later one counts.

${[earlier, cut, ...whole].filter(Boolean).join('\n\n')}

A message is for the agents it’s to, and for those they bring in. Don’t ask another agent about one it has answered, or do its work again. Before you start or ask for work, check which part of them that serves. What serves none of it, however real, goes in the report in a line. Whoever leads checks each part is done before the last report.`;
}
