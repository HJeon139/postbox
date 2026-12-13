// What the person asked for, kept in front of an agent that a teammate woke (designs/architecture/walk-away-uat.md).
// Such a turn’s request is the teammate’s message, and “your task is this turn’s request” made that the whole task: the
// person’s own words were only in the agent’s earlier context, which a compaction drops, or were never given to an
// agent the person didn’t address. So the turn carries them, in the person’s words, as facts of the room. A turn the
// person’s message started has it already.

import { markedItemsOf } from '../shared/marked-items.mjs';
import { partEnd } from '../shared/text-parts.mjs';

/** How much of it a turn carries: most asks whole, and a long one’s start with the id that reads the rest. */
export const ASK_CHARS = 1_500;
/** A message shorter than this (“thanks”, “go on”) is given with the one before it, which it’s about. */
const SHORT = 120;
/** The most messages it goes back over. */
const MOST = 3;

/**
 * The person’s newest messages that say what this conversation is for now, oldest first, or none when the turn is
 * theirs. It reads the index of their messages, so its cost doesn’t grow with the room.
 * @param {any} rt @param {any} turn @returns {{ id: string, text: string, to: string[] }[]}
 */
export function askedFor(rt, turn) {
  const message = turn.asked?.message;
  const entries = message?.entries ?? [];
  if (message?.kind === 'user' || message?.kind === 'event' || entries.some((/** @type {any} */ e) => e.from === 'you')) return [];
  const conversation = rt.threads.lineage(turn.threadId).at(-1) ?? turn.threadId;
  const said = markedItemsOf(rt.store.items(conversation), 'said');
  const out = [];
  for (let i = said.length - 1; i >= 0 && out.length < MOST; i--) {
    out.unshift({ id: said[i].id, text: String(said[i].text ?? ''), to: said[i].to ?? [] });
    if (said[i].text.length >= SHORT) break;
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
