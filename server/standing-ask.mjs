// What the person asked for, kept in front of an agent that a teammate woke (designs/architecture/walk-away-uat.md).
// Such a turn’s request is the teammate’s message, and “your task is this turn’s request” made that the whole task: the
// person’s own words were only in the agent’s earlier context, which a compaction drops, or were never given to an
// agent the person didn’t address. So the turn carries them, in the person’s words, as facts of the room, and so does a turn
// their “carry on” starts. A turn whose request says what they want has it already.

import { markedItemsOf } from '../shared/marked-items.mjs';
import { partEnd } from '../shared/text-parts.mjs';

/** How much of it a turn carries: most asks whole, and a long one’s start with the id that reads the rest. */
export const ASK_CHARS = 1_500;
/** A message shorter than this (“thanks”, “go on”) is given with the one before it, which it’s about. */
const SHORT = 120;
/** The most messages it goes back over. */
const MOST = 3;

/**
 * What a turn’s own request holds of the person’s: the ids of their messages in it, and whether it needs no more, since
 * one of them says what it wants, or they acted on a block. @param {any} message
 */
function givenIn(message) {
  if (message?.kind === 'user' || message?.kind === 'event') return { ids: new Set([message.itemId]), whole: !isShort(message.text) };
  const theirs = (message?.entries ?? []).filter((/** @type {any} */ e) => e.from === 'you');
  return { ids: new Set(theirs.map((/** @type {any} */ e) => e.itemId)), whole: theirs.some((/** @type {any} */ e) => e.source !== 'person') };
}

const isShort = (/** @type {unknown} */ text) => typeof text === 'string' && text.length < SHORT;

/**
 * The person’s newest messages that say what this turn’s thread is for now, oldest first, without those the turn gives
 * as its request: none when one of those says it, and the ask before it when it’s “carry on”. In a topic thread, what
 * they asked there comes first, and what they asked in its conversation only when nothing there says it. It reads the
 * index of their messages, so its cost doesn’t grow with the room.
 * @param {any} rt @param {any} turn @returns {{ id: string, text: string, to: string[] }[]}
 */
export function askedFor(rt, turn) {
  const given = givenIn(turn.asked?.message);
  if (given.whole) return [];
  const out = [];
  let looked = 0;
  for (const threadId of rt.threads.lineage(turn.threadId)) {
    const said = markedItemsOf(rt.store.items(threadId), 'said');
    for (let i = said.length - 1; i >= 0 && looked < MOST; i--, looked++) {
      const { id, text, to = [] } = said[i];
      if (!given.ids.has(id)) out.unshift({ id, text: String(text), to });
      if (!isShort(text)) return out;
    }
  }
  return out;
}

/** One message as the turn gives it. @param {{ id: string, text: string, to: string[] }} m */
function line({ id, text, to }) {
  const cut = text.length > ASK_CHARS;
  const words = cut ? `${text.slice(0, partEnd(text, ASK_CHARS))}… (read_message { id: "${id}" } has the rest)` : text;
  return `[${id}] To ${to.length ? to.join(' and ') : 'the room'}: ${words}`;
}

/** The section a turn’s facts carry, or nothing. @param {{ id: string, text: string, to: string[] }[]} [asked] */
export function askedText(asked = []) {
  if (!asked.length) return '';
  return `## What the person asked for

${asked.map(line).join('\n\n')}

That’s what everyone’s work here is for, and it stays so until it’s done, however many agents raise something else. Before you start or ask for work, check which part of it that serves. What serves none of it, however real, goes in the report in a line. Whoever leads checks each part is done before the last report.`;
}
