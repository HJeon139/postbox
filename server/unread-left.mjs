// What still waited for an agent as it’s removed, passed on rather than dropped with its inbox (#2553;
// designs/rooms-at-scale.md, “Delete”). A temporary agent’s goes to the agent that started it, or the nearest above that
// one still here, which can act on it; anyone else’s is one line for the person, which rings no one.

import { namesOf } from '../shared/review-words.mjs';
import { cutText, partEnd } from '../shared/text-parts.mjs';
import { clip } from './helpers.mjs';
import { handoffOf } from './review-required.mjs';
import { removedTells } from './review-rereview.mjs';

/** The most of one message the line for the person quotes: it names the message, which stays in the room. */
const QUOTE_FOR_PERSON = 120;
/** The most its starter is given of all the messages together: a turn cuts one entry at READING.mention, and the notices follow. */
const QUOTES_FOR_STARTER = 12_000;

/**
 * Whether one waiting entry is passed on. A notice asks nothing, so it goes quietly, and a temporary agent’s task is its
 * starter’s own words, answered by the result that says it closed. The person’s own message is posted in the room
 * already, waking no one (message-queue.mjs), so a line quoting it would show it twice. A mention, a review or an ask to
 * review from an agent still here is settled as the agent goes: its sender is told (dropWakes, side-threads.mjs;
 * removedTells). The person’s answers, and a review whose sender has gone, are passed on. A closing temporary agent’s
 * mentions and the person’s messages were turned away before it was removed (turnAway, child-close.mjs), so they no
 * longer wait.
 * @param {any} rt @param {any} se @param {any} e
 */
function passesOn(rt, se, e) {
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
 * block, what was done there; with no words at all, only who sent it, and its item’s id. A check’s own text can be only a
 * label (“Background job ended”), so its message’s comes first.
 * @param {any} rt @param {any} e @param {(text: string) => string} quote
 */
function said(rt, e, quote) {
  const item = e.itemId ? rt.store.pending.item(e.threadId, e.itemId) : null;
  const text = (e.source === 'check' && e.message?.text) || e.text || e.message?.text || item?.text || eventSays(e.message?.event);
  const who = senderName(e.from);
  const ref = e.itemId ? `, ${e.itemId}` : '';
  const from = `${who} (${e.source}${ref})`;
  return text ? `${from}: “${quote(String(text))}”` : from;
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
 * The nearest agent above a temporary one that’s still here to hear: the one that started it, or, while that one is
 * leaving too, the one that started that, and so on up (handoffOf). threadId: where it hears of the one it started;
 * passed: the handles of those that are leaving between them. Null with none left, or for an agent no agent started.
 * @param {any} rt @param {any} se @returns {{ by: any, threadId: string, passed: string[] } | null}
 */
function starterOf(rt, se) {
  const { to: by, passed } = handoffOf(rt, se.threadId, se, se);
  if (!by || by.retiredFork) return null;
  const own = passed.length ? rt.personas.byHandle(passed.at(-1)) : rt.store.pending.persona(se.personaId);
  return { by, threadId: own?.child?.replyTo ?? by.threadId, passed };
}

/**
 * The entries still waiting for an agent being removed, read once its turn is stopped and before they’re stopped with it.
 * @param {any} rt @param {any} se @returns {any[]}
 */
export const unreadOf = (rt, se) => rt.delivery.waiting(se.id).filter((/** @type {any} */ e) => passesOn(rt, se, e));

/**
 * What its starter is told: the messages it left unread, then the notices for its next turn. Empty when neither waited.
 * passed: those between them that are leaving too, the one that started it first.
 * @param {any} rt @param {any} se @param {any[]} unread @param {string[]} notes @param {string[]} passed
 */
function starterText(rt, se, unread, notes, passed) {
  const share = Math.floor(QUOTES_FOR_STARTER / unread.length);
  const asks = unread.map((e) => `- ${said(rt, e, (text) => quoted(text, share))}`).join('\n');
  const told = notes.map((n) => `- ${n}`).join('\n');
  if (!asks && !told) return '';
  const what = asks ? `${count(unread.length)} waiting for it` : 'its notices for its next turn';
  const too = passed.length ? ` ${namesOf(passed)} ${passed.length > 1 ? 'have' : 'has'} left too, so this comes to you.` : '';
  const head = `${se.handle}, which ${passed[0] ?? 'you'} started, left before it read ${what}.${too}`;
  if (!asks) return `${head}\n\n${told}`;
  const rest = told ? `\n\nNor had it read its notices for its next turn:\n\n${told}` : '';
  return `${head} Act on what still needs it:\n\n${asks}${rest}`;
}

/**
 * Whether the person’s line names an entry: not a command of theirs, whose line is in the room already, nor a check of the
 * agent’s own work, which nobody else can act on, unless it’s what another agent left unread (passUnread’s own, `about`).
 * @param {any} e
 */
const forPerson = (e) => e.source !== 'command' && (e.source !== 'check' || Boolean(e.about?.left));

/**
 * Passes on what an agent being removed never read: its waiting entries (unreadOf) and the notices for its next turn
 * (sessions.tell). Its starter, or the nearest above it still here, gets one entry with all of them, which wakes it, or a
 * notice for its next turn when only notices waited. With no starter, the person gets one plain line in `where`, a thread
 * that stays, naming what waited for it (forPerson); notices ask nothing of them, so alone they go quietly.
 * @param {any} rt @param {any} se @param {any[]} unread @param {string | null} where
 */
export function passUnread(rt, se, unread, where) {
  const starter = starterOf(rt, se);
  if (starter) {
    const notes = (se.context ?? []).map((/** @type {string} */ c) => c.replace(/^\[Postbox\] /, ''));
    const text = starterText(rt, se, unread, notes, starter.passed);
    // While the person’s Stop of its starter closes it, nothing wakes its starter: it reads this next turn.
    const quiet = rt.delivery.stopping.has(starter.by.id);
    if (unread.length && !quiet) rt.delivery.send({ sessionId: starter.by.id, threadId: starter.threadId, source: 'check', text, about: { left: se.handle } });
    else if (text) rt.sessions.tell(starter.by.id, text);
    return;
  }
  const named = unread.filter(forPerson);
  if (!named.length || !where) return;
  const text = `@${se.handle} left before it read ${count(named.length)} waiting for it: ${named.map((e) => said(rt, e, (words) => clip(words, QUOTE_FOR_PERSON))).join('; ')}`;
  rt.threads.addItem(where, { kind: 'system', variant: 'child-gone', text });
}

/** @param {number} n */
const count = (n) => (n === 1 ? 'a message' : `${n} messages`);
