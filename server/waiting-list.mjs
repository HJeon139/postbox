// What else waits for an agent as a turn starts (#2417): who wrote, where, and the start of what they said. An agent with
// thirty messages waiting saw one at a time, with no more than a count of the rest, so it couldn’t plan for them, put what
// matters first, or give work in them to a temporary agent before its turn for each came.
//
// The person’s words are left out: until an agent reads a message of theirs, they can still change it or take it back.

import { cutText } from '../shared/text-parts.mjs';
import { sameBlockAnswer } from './entry-groups.mjs';
import { takeable } from './entry-held.mjs';

/** The most lines of it, and of each message. */
const LINES = 8;
const SAID = 120;

/** A handle or a message with no @, so a copy of the line wakes no one. @param {unknown} s */
const bare = (s) => String(s ?? '').replaceAll('@', '');
/** One line of what was said. @param {unknown} s */
const oneLine = (s) => cutText(bare(s).replace(/\s+/g, ' ').trim(), SAID);

/** @param {any} e */
const byPerson = (e) => e.from === 'you' || e.source === 'person' || e.source === 'command';

/**
 * A thread is named after its first message, so one the person wrote that still waits leaves its thread’s name out too.
 * @param {any} rt @param {any} se @param {any} e @param {any[]} waiting
 */
function whereOf(rt, se, e, waiting) {
  if (e.threadId === se.threadId) return 'in the conversation';
  const thread = rt.store.pending.thread(e.threadId);
  const unread = waiting.some((w) => byPerson(w) && w.itemId === thread?.rootItemId);
  return unread || !thread?.title ? `in the thread ${e.threadId}` : `in the thread “${oneLine(thread.title)}”`;
}

/** @param {any} e */
const whoOf = (e) => (byPerson(e) ? 'the person' : bare(e.from) || 'Postbox');

/** What an entry is about. @param {any} rt @param {any} e @param {number} n  how many of its block come with it */
function aboutOf(rt, e, n) {
  const event = e.message?.event;
  if (e.source === 'review' && event) return n > 1 ? `${n} reviews of “${event.blockId}”, read together` : `a review of “${event.blockId}”`;
  if (event?.blockId) return `${e.source === 'rereview' ? 'a re-review of' : 'on'} “${event.blockId}”${n > 1 ? `, ${n} that come together` : ''}`;
  if (byPerson(e)) return 'a message';
  const said = oneLine(e.itemId ? rt.store.pending.item(e.threadId, e.itemId)?.text : e.text);
  return `“${said}”${e.itemId ? ` [${e.itemId}]` : ''}`;
}

/**
 * What waits for an agent, oldest first, or ''. A notice isn’t listed: it starts no turn. @param {any} rt @param {any} se  as written
 * @returns {string}
 */
export function waitingText(rt, se) {
  const waiting = takeable(rt.delivery, se.id).filter((/** @type {any} */ e) => e.source !== 'notice');
  if (!waiting.length) return '';
  /** @type {any[][]} those one turn takes together, as one line */
  const groups = [];
  for (const e of waiting) {
    const group = groups.find(([lead]) => sameBlockAnswer(lead, e));
    if (group) group.push(e);
    else groups.push([e]);
  }
  const lines = groups.slice(0, LINES).map(([e, ...more]) => `- ${whoOf(e)}, ${whereOf(rt, se, e, waiting)}: ${aboutOf(rt, e, more.length + 1)}`);
  if (groups.length > LINES) lines.push(`- and ${groups.slice(LINES).reduce((n, g) => n + g.length, 0)} more`);
  const n = waiting.length;
  return `[Postbox] ${n} more ${n === 1 ? 'message waits' : 'messages wait'} for you, and ${n === 1 ? 'gets' : 'each gets'} its turn after this one, so don’t answer ${n === 1 ? 'it' : 'them'} here. read_message reads one by its id, and start_agent with it as message gives one from another agent to a temporary agent, which answers it for you.\n${lines.join('\n')}`;
}
