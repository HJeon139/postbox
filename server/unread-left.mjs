// What still waited for an agent as it’s removed, passed on rather than dropped with its inbox (#2553;
// designs/rooms-at-scale.md, “Delete”). A temporary agent’s goes to the agent that started it, which can act on it;
// anyone else’s is one line for the person, which rings no one.

import { cutText, partEnd } from '../shared/text-parts.mjs';
import { clip } from './helpers.mjs';
import { removedTells } from './review-rereview.mjs';

/** The most of one message the line for the person quotes: it names the message, which stays in the room. */
const QUOTE_FOR_PERSON = 120;
/** The most its starter is given of all the messages together: a turn cuts one entry at READING.mention, and the notices follow. */
const QUOTES_FOR_STARTER = 12_000;

/**
 * Whether one waiting entry is passed on. A notice asks nothing, so it goes quietly, and a temporary agent’s task is its
 * starter’s own words, answered by the result that says it closed. The person’s own message is posted in the room
 * already, waking no one (message-queue.mjs), so a line quoting it would show it twice. A mention or a review from an agent still here is
 * already settled as the agent goes (dropWakes, side-threads.mjs): its sender is told. The person’s answers, and a review
 * whose sender has gone, are passed on. A closing temporary agent’s mentions and the person’s messages were turned away
 * before it was removed (turnAway, child-close.mjs), so they no longer wait.
 * @param {any} rt @param {any} se @param {any} e
 */
function passed(rt, se, e) {
  if (e.source === 'notice' || e.source === 'task' || e.source === 'person') return false;
  // That its own review’s reviewer left: whoever can show the review again hears so as this one goes (authorLeft, #2545).
  if (e.source === 'review' && e.message?.event?.action === 'left') return false;
  if (e.source !== 'answer' && removedTells(rt, e)) return false;
  if (e.source !== 'mention' || !e.from) return true;
  const sender = rt.sessions.pendingIn(rt.threads.conversationToWrite(e.threadId)).find((/** @type {any} */ x) => x.handle === e.from);
  return !sender || sender.retiredFork || sender.id === se.id;
}

/**
 * A message’s text for its starter, its line breaks and paths as they were. A long one loses its middle: a result ends
 * with its branch and the commands that apply it (workText, child-close.mjs). @param {string} text @param {number} max
 */
function quoted(text, max) {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  return `${cutText(text, half)}… (its middle is cut) …${text.slice(partEnd(text, text.length - half))}`;
}

/** Who sent an entry, as a line names them. @param {string | undefined} from */
function senderName(from) {
  if (from === 'you') return 'the person';
  return from ? `@${from}` : 'Postbox';
}

/**
 * What one entry said, as quote cuts it: its own text, its message’s, its item’s, or, for an answer or a review on a
 * block, what was done there. @param {any} rt @param {any} e @param {(text: string) => string} quote
 */
function said(rt, e, quote) {
  const item = e.itemId ? rt.store.pending.item(e.threadId, e.itemId) : null;
  const text = e.text || e.message?.text || item?.text || eventSays(e.message?.event);
  const who = senderName(e.from);
  const ref = e.itemId ? `, ${e.itemId}` : '';
  return `${who} (${e.source}${ref}): “${quote(String(text))}”`;
}

/** An answer’s or a review’s words: its question and answer, or its action on its block and the values it sent. @param {any} ev */
function eventSays(ev) {
  if (!ev) return '';
  // A late answer carries its question and what the person chose, or null when they dismissed it (lateAnswer).
  if (ev.question) return `${ev.question.text}: ${ev.question.answer ?? 'dismissed'}`;
  const values = ev.values && Object.keys(ev.values).length ? `: ${JSON.stringify(ev.values)}` : '';
  return `${ev.action} on ${ev.blockId}${values}`;
}

/**
 * The agent that started a temporary agent, while it’s still here to hear: not one going too, whose own removal passes
 * this on in turn. @param {any} rt @param {any} se
 */
function starterOf(rt, se) {
  const child = rt.store.pending.persona(se.personaId)?.child;
  const by = child && rt.store.pending.session(child.by);
  if (!by || by.retiredFork || rt.delivery.leaving.has(by.id)) return null;
  return { by, threadId: child.replyTo ?? by.threadId };
}

/**
 * The entries still waiting for an agent being removed, read once its turn is stopped and before they’re stopped with it.
 * @param {any} rt @param {any} se @returns {any[]}
 */
export const unreadOf = (rt, se) => rt.delivery.waiting(se.id).filter((/** @type {any} */ e) => passed(rt, se, e));

/**
 * What its starter is told: the messages it left unread, then the notices for its next turn. Empty when neither waited.
 * @param {any} rt @param {any} se @param {any[]} unread @param {string[]} notes
 */
function starterText(rt, se, unread, notes) {
  const share = Math.floor(QUOTES_FOR_STARTER / unread.length);
  const asks = unread.map((e) => `- ${said(rt, e, (text) => quoted(text, share))}`).join('\n');
  const told = notes.map((n) => `- ${n}`).join('\n');
  const left = `${se.handle}, which you started, left before it read`;
  const parts = [];
  if (asks) parts.push(`${left} ${count(unread.length)} waiting for it. Act on what still needs it:\n\n${asks}`);
  if (told) parts.push(`${asks ? 'Nor had it read its' : `${left} its`} notices for its next turn:\n\n${told}`);
  return parts.join('\n\n');
}

/**
 * Passes on what an agent being removed never read: its waiting entries (unreadOf) and the notices for its next turn
 * (sessions.tell). Its starter gets one entry with all of them, which wakes it, or a notice for its next turn when only
 * notices waited. With no starter, the person gets one plain line in `where`, a thread that stays, naming what waited;
 * notices ask nothing of them, so alone they go quietly.
 * @param {any} rt @param {any} se @param {any[]} unread @param {string | null} where
 */
export function passUnread(rt, se, unread, where) {
  const starter = starterOf(rt, se);
  if (starter) {
    const notes = (se.context ?? []).map((/** @type {string} */ c) => c.replace(/^\[Postbox\] /, ''));
    const text = starterText(rt, se, unread, notes);
    // While the person’s Stop of its starter closes it, nothing wakes its starter: it reads this next turn.
    const quiet = rt.delivery.stopping.has(starter.by.id);
    if (unread.length && !quiet) rt.delivery.send({ sessionId: starter.by.id, threadId: starter.threadId, source: 'check', text });
    else if (text) rt.sessions.tell(starter.by.id, text);
    return;
  }
  if (!unread.length || !where) return;
  const text = `@${se.handle} left before it read ${count(unread.length)} waiting for it: ${unread.map((e) => said(rt, e, (words) => clip(words, QUOTE_FOR_PERSON))).join('; ')}`;
  rt.threads.addItem(where, { kind: 'system', variant: 'child-gone', text });
}

/** @param {number} n */
const count = (n) => (n === 1 ? 'a message' : `${n} messages`);
