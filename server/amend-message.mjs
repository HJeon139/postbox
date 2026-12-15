// amend_message (#212): an agent corrects its own message, at any time. The message keeps its place and shows the new
// text, marked as edited with the reason. `edits` keeps two earlier texts, however often it’s amended: the original, which
// stays one click away, and the one before the latest, for the diff. Each edit also shows as a line of its own in the
// conversation (a system line, variant 'amended'), which other agents’ catch-up reports (amended-line.mjs).

import { LIMITS } from '../shared/limits.mjs';
import { parseMentions } from '../shared/text.mjs';
import { cutText } from '../shared/text-parts.mjs';

const REASON = 500;

/**
 * @param {any} rt @param {string} sessionId @param {{ id?: unknown, text?: unknown, reason?: unknown }} [args]
 * @returns {{ ok: boolean, message: string }}
 */
export function amendMessage(rt, sessionId, { id, text, reason } = {}) {
  const se = rt.session(sessionId);
  const key = String(id ?? '').trim();
  if (!key) return { ok: false, message: `Name your message: amend_message { id, text, reason }.${latestOf(rt, se)}` };
  // One line: a reason with line breaks would read in another agent’s catch-up as lines of its own.
  const why = String(reason ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!why) return { ok: false, message: 'amend_message needs a reason, which the person reads beside the edit.' };
  if (typeof text !== 'string' || !text.trim()) return { ok: false, message: 'amend_message needs the whole new text of the message.' };
  if (text.length > LIMITS.longText)
    return {
      ok: false,
      message: `The new text is ${text.length.toLocaleString('en-US')} characters. A message holds up to ${LIMITS.longText.toLocaleString('en-US')}.`,
    };
  const found = rt.threads.conversationThreads(se.threadId).flatMap((th) => {
    const it = rt.store.pending.item(th, key);
    return it ? [[th, it]] : [];
  });
  if (!found.length) return { ok: false, message: `There’s no message “${cutText(key, 80)}” in this conversation.${latestOf(rt, se)}` };
  const [[threadId, it]] = found;
  // Only an agent’s own words: the person’s and another agent’s are not this agent’s to change.
  if (it.kind !== 'agent' || it.sessionId !== se.id)
    return { ok: false, message: `You can amend only your own messages, not the person’s or another agent’s.${latestOf(rt, se)}` };
  if (it.status === 'retried') return { ok: false, message: 'That message was retried, and its retry replaced it. Amend the retry.' };
  if (it.status === 'streaming') return { ok: false, message: 'That message is still being written. Amend it once it’s done.' };
  if (!it.text) return { ok: false, message: 'That message has no text to amend.' };
  if (it.text === text) return { ok: false, message: 'That’s the text it already has. Send the corrected text.' };
  const edits = it.edits ?? [];
  const note = unwoken(rt, threadId, it.text, text); // before the write, which changes `it`
  const edit = { n: (edits.at(-1)?.n ?? 0) + 1, text: it.text, reason: cutText(why, REASON), at: Date.now() };
  rt.threads.patchItem(threadId, it.id, { text, edits: [...edits.slice(0, 1), edit] });
  rt.threads.addItem(threadId, { kind: 'system', variant: 'amended', handle: se.handle, sessionId: se.id, itemId: it.id, n: edit.n, reason: edit.reason });
  return {
    ok: true,
    message: `Amended your message ${it.id}. It shows as edited, with your reason and what it said before.${note}`,
  };
}

/** An edit wakes no one, as a block’s text doesn’t, so an agent it newly names is told of in the answer. @param {any} rt @param {string} threadId @param {string} before @param {string} after */
function unwoken(rt, threadId, before, after) {
  const handles = rt.sessions.in(rt.threads.conversationToWrite(threadId)).map((/** @type {any} */ x) => x.handle);
  const was = parseMentions(before, handles);
  const named = parseMentions(after, handles).filter((h) => !was.includes(h));
  return named.length ? ` An edit wakes no one: to reach ${named.map((h) => `@${h}`).join(' and ')}, name them in a new message.` : '';
}

/** The agent’s latest messages where it works, with their ids: a turn gives it the others’ ids and not its own. @param {any} rt @param {any} se */
function latestOf(rt, se) {
  const mine = rt.store.pending
    .items(se.threadId)
    .filter((/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === se.id && i.text && i.status !== 'streaming');
  const named = mine.slice(-3).map((/** @type {any} */ i) => `${i.id} “${cutText(i.text.replace(/\s+/g, ' '), 60)}”`);
  return named.length ? ` Your latest: ${named.join('; ')}.` : ' You have none here yet.';
}
