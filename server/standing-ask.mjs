// What the person has said, kept in front of every agent in every turn (designs/architecture/walk-away-uat.md, “What
// agents are told”). The person’s messages that started the turn aren’t given twice.

import { markedBelow, markedItemsOf } from '../shared/marked-items.mjs';
import { partEnd } from '../shared/text-parts.mjs';
import { KEPT_CHARS, KEPT_HEADING, keptFor, keptText } from './standing-kept.mjs';

/** The most of one message a turn carries whole. */
export const ASK_CHARS = 1_500;
/** The most of all the whole ones together, and of all the lines. Both together are about 1,000 tokens. */
const WHOLE_CHARS = 2_000;
const LINES_CHARS = 2_000;
/** How much of an older message its line has. */
const LINE = 100;
/** After a compaction: the most of one message to the agent, and of all the whole ones, about 15,000 tokens (#2035). */
const AGAIN_CHARS = 5_000;
const AGAIN_WHOLE_CHARS = 60_000;
/**
 * The most the section holds outside a compaction’s first turn: under 5,200 for the newest, then the kept part’s
 * heading and lines (server/standing-kept.mjs).
 */
export const SECTION_CHARS = 5_200 + KEPT_HEADING.length + KEPT_CHARS;

/** @typedef {{ id: string, text: string, to: string[], answered?: boolean }} Said  one message of the person’s, whom it was to, and whether they’ve answered */
/**
 * The messages a turn carries, oldest first, and how many came before them. kept: what still stands, which the newest
 * leave out. again: the agent’s handle, on its first turn after a compaction.
 * @typedef {{ said: Said[], left: number, kept?: import('./standing-kept.mjs').Kept[], again?: string | null }} Asked
 */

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
 * How many of a thread’s messages of the person older than the newest MOST the kept part gives: given there, they
 * aren’t left out. Reads the newest MOST of one index, and the kept index, which holds 12 or so. @param {readonly any[]} items
 * @param {Set<string>} given  the kept part’s ids
 */
function keptBefore(items, given) {
  const window = markedBelow(items, 'said', items.length, 0, MOST);
  if (!window.more) return 0;
  const from = /** @type {number} */ (window.at.at(-1));
  // A kept message is one of the said: the reader keeps only what the person said or answered.
  return markedBelow(items, 'kept', from, 0, Infinity).at.filter((p) => items[p].kind === 'user' && given.has(items[p].id)).length;
}

/**
 * The person’s messages where the turn runs, its conversation’s before a topic thread’s own. It reads only the newest of
 * an index of them, so its cost doesn’t grow with the room. @param {any} rt @param {any} turn @returns {Asked}
 */
export function askedFor(rt, turn) {
  const given = givenBy(turn.asked?.message);
  // Nor one the person removed for this agent before it was read (#1404).
  const skip = (/** @type {any} */ it) => given.has(it.id) || Boolean(it.removedFor?.includes(turn.sessionId));
  const lineage = rt.threads.lineage(turn.threadId);
  const kept = keptFor(rt, lineage, skip);
  const inKept = new Set(kept.map((k) => k.id));
  let left = 0;
  const said = lineage.map((/** @type {string} */ id) => {
    const items = rt.store.items(id);
    const here = markedItemsOf(items, 'said');
    left += Math.max(0, here.length - MOST) - keptBefore(items, inKept);
    return here.slice(-MOST);
  });
  const list = said
    .reverse()
    .flat()
    .filter((/** @type {any} */ it) => !skip(it) && !inKept.has(it.id));
  const here = list.length ? rt.sessions.in(rt.threads.lineage(turn.threadId).at(-1)) : [];
  return {
    said: list.map((/** @type {any} */ it) => ({ id: it.id, text: String(it.text), to: it.to ?? [], answered: answered(rt, here, it) })),
    left,
    kept,
    again: turn.asksDue ? (here.find((/** @type {any} */ se) => se.id === turn.sessionId)?.handle ?? null) : null,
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
 * fit whole, none before it is whole, so the list reads in one order. After a compaction (`again`), the whole ones reach
 * much further back, past WHOLE_CHARS only for those to the agent or the room: one to another agent is cut in its place.
 * @param {Asked} asked
 */
function fitted({ said, left, again }) {
  /** @type {string[]} */
  const whole = [];
  /** @type {string[]} */
  const lines = [];
  const most = again ? AGAIN_CHARS : ASK_CHARS;
  let room = again ? AGAIN_WHOLE_CHARS : WHOLE_CHARS;
  let pastNear = room - WHOLE_CHARS;
  let lineRoom = LINES_CHARS;
  let full = false;
  for (const m of said.toReversed()) {
    const rest = ` (read_message { id: "${m.id}" } has the rest)`;
    const toIt = !again || !m.to.length || m.to.includes(again);
    const text = line(m, most, rest);
    if (!full && text.length <= room - (toIt ? 0 : pastNear)) {
      room -= text.length;
      whole.unshift(text);
      continue;
    }
    if (toIt) full = true;
    else pastNear = Infinity;
    const cut = lineRoom && line({ ...m, text: oneLine(m.text) }, LINE, full ? '' : rest);
    if (!cut || cut.length > lineRoom) {
      // Nor is any before it listed, so there’s nothing more to read once no whole one fits either.
      if (full) break;
      lineRoom = 0;
      continue;
    }
    lineRoom -= cut.length;
    (full ? lines : whole).unshift(cut);
  }
  return { whole, lines, before: left + said.length - whole.length - lines.length };
}

/** What an agent is told on its first turn after a compaction, whose summary may have dropped a rule (#2035). */
const AGAIN =
  'Your conversation was summarized since you were last given these whole, and a summary can drop a rule. So the messages to you are whole again below, as far back as fits. Read them for what still holds, such as what you may not do and how the person wants work done, and keep to it.';

/** The section a turn’s facts carry, or nothing. @param {Asked} [asked] */
export function askedText(asked = NOTHING) {
  if (!asked.said.length && !asked.kept?.length) return '';
  const { whole, lines, before } = fitted(asked);
  // After a compaction, some of those left out may be to other agents, from between the whole ones.
  const [one, many] = asked.again ? ['other isn’t', 'others aren’t'] : ['earlier one isn’t', 'earlier ones aren’t'];
  const earlier = before ? `${before} ${before === 1 ? one : many} listed: search_conversation finds one by its words.` : '';
  const cut = lines.length ? `Cut to their start; read_message { id } has the rest:\n${lines.join('\n')}` : '';
  return `## What the person has said here

Oldest first. “Answered” means the agent it’s to has replied, so a question is closed, but a job or a rule holds until it’s done or a later message changes it, however many agents raise something else. Where two disagree, the later one counts.

${[keptText(asked.kept ?? []), asked.again ? AGAIN : '', earlier, cut, ...whole].filter(Boolean).join('\n\n')}

A message is for the agents it’s to, and for those they bring in. Don’t ask another agent about one it has answered, or do its work again. Before you start or ask for work, check which part of them that serves. What serves none of it, however real, goes in the report in a line. Whoever leads checks each part is done before the last report.`;
}
