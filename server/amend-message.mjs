// amend_message (#212): an agent corrects its own message, at any time. The message keeps its place and shows the new
// text, marked as edited with the reason, and keeps each earlier text (`edits`) one click away. The edit also shows as
// a line of its own in the conversation (a system line, variant 'amended'), which other agents’ catch-up reports.

import { SENDING } from '../shared/limits.mjs';
import { cutText } from '../shared/text-parts.mjs';

/** The most characters its earlier texts keep in all, newest first: past it the oldest go, so one message stays bounded. */
const KEPT_CHARS = 4 * SENDING.message;
const REASON = 500;

/**
 * @param {any} rt @param {string} sessionId @param {{ id?: unknown, text?: unknown, reason?: unknown }} [args]
 * @returns {{ ok: boolean, message: string }}
 */
export function amendMessage(rt, sessionId, { id, text, reason } = {}) {
  const se = rt.session(sessionId);
  const key = String(id ?? '').trim();
  if (!key) return { ok: false, message: 'Name your message: amend_message { id, text, reason }, with an id from read_conversation.' };
  // One line: a reason with line breaks would read in another agent’s catch-up as lines of its own.
  const why = String(reason ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!why) return { ok: false, message: 'amend_message needs a reason, which the person reads beside the edit.' };
  if (typeof text !== 'string' || !text.trim()) return { ok: false, message: 'amend_message needs the whole new text of the message.' };
  if (text.length > SENDING.message)
    return {
      ok: false,
      message: `The new text is ${text.length.toLocaleString('en-US')} characters. A message holds up to ${SENDING.message.toLocaleString('en-US')}.`,
    };
  const found = rt.threads.conversationThreads(se.threadId).flatMap((th) => {
    const it = rt.store.pending.item(th, key);
    return it ? [[th, it]] : [];
  });
  if (!found.length) return { ok: false, message: `There’s no message “${cutText(key, 80)}” in this conversation. read_conversation gives each item’s id.` };
  const [[threadId, it]] = found;
  // Only an agent’s own words: the person’s and another agent’s are not this agent’s to change.
  if (it.kind !== 'agent' || it.sessionId !== se.id)
    return { ok: false, message: 'You can amend only your own messages, not the person’s or another agent’s.' };
  if (it.status === 'retried') return { ok: false, message: 'That message was retried, and its retry replaced it. Amend the retry.' };
  if (it.status === 'streaming') return { ok: false, message: 'That message is still being written. Amend it once it’s done.' };
  if (!it.text) return { ok: false, message: 'That message has no text to amend.' };
  if (it.text === text) return { ok: false, message: 'That’s the text it already has. Send the corrected text.' };
  const edit = { text: it.text, reason: cutText(why, REASON), at: Date.now() };
  rt.threads.patchItem(threadId, it.id, { text, edits: keepNewest([...(it.edits ?? []), edit]) });
  rt.threads.addItem(threadId, { kind: 'system', variant: 'amended', handle: se.handle, itemId: it.id, reason: edit.reason });
  return { ok: true, message: `Amended your message ${it.id}. It shows as edited, with your reason and what it said before.` };
}

/** The newest edits whose texts fit KEPT_CHARS in all, and always the latest. @param {{ text: string }[]} edits */
function keepNewest(edits) {
  let total = 0;
  const kept = [];
  for (const e of edits.toReversed()) {
    total += e.text.length;
    if (kept.length && total > KEPT_CHARS) break;
    kept.unshift(e);
  }
  return kept;
}
