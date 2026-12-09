// A host turn’s kept replies (#439, #2083): the replies a session keeps for its host turns’ repeats, so a repeat gets
// the same answer and is never applied twice. Each is added by an event of its own, session.reply, which carries only
// that reply: kept in the session’s patch, the whole list, about 44 KB on a busy turn, went to the log with every one.

import { setField } from './state-writes.mjs';
/** The replies a session keeps, at most: the newest stay. */
export const KEPT_REPLIES = 200;

/**
 * The session with one more kept reply, as a new object, as a patch makes one: the oldest past KEPT_REPLIES dropped.
 * @param {Record<string, any>} se @param {{ reply: Record<string, any> }} d  the event’s data
 */
export function withReply(se, d) {
  return { ...se, remoteReplies: [...(se.remoteReplies ?? []), d.reply].slice(-KEPT_REPLIES) };
}

/**
 * session.reply, as the reducer applies it: a reply for a session that’s gone changes nothing, and one without its
 * reply is refused before it changes anything (#609). @param {any} s @param {any} d
 */
export function addReply(s, d) {
  if (!s.sessions[d.id]) return;
  if (!d.reply || typeof d.reply !== 'object') throw new Error('A kept reply event needs its reply.');
  setField(s.sessions, d.id, withReply(s.sessions[d.id], d));
}
