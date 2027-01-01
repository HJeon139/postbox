// A host call’s pictures (#2581, server/review-pictures.mjs): a call goes to Postbox with `images` only when its shim
// and the driving Postbox both said they take them (`features`), and waits for that Postbox’s to be known; an answer
// that goes without its pictures says so in place of the line that said they follow.

import { REMOTE_LIMITS } from '../../../shared/remote-protocol.mjs';
import { PICTURES_FOLLOW } from '../../../shared/remote-protocol-parts.mjs';
import { cutText } from '../../../shared/text-parts.mjs';
import { settled } from './broker-offline.mjs';
import { otherDriver } from './broker-state.mjs';

/**
 * @typedef {import('./broker-state.mjs').Broker} Broker
 * @typedef {import('./broker-state.mjs').Tool} Tool
 */

/**
 * A call as it goes to Postbox: with `images` when its reply may carry a review’s pictures (#2581), which is when its
 * shim and the driving Postbox each said they take them (`features`), so neither gets a field it would refuse.
 * @param {Broker} b @param {Tool} t
 */
export const toolBody = (b, t) => ({ turn: t.turn, id: t.id, name: t.name, args: t.args ?? {}, ...(t.images && b.driverImages() ? { images: true } : {}) });

/**
 * Sends a call to Postbox, or, for one whose shim takes pictures while the driving Postbox hasn’t yet said whether it
 * does (its `features` come after its welcome, so after a hello’s resend), holds it until it has (featuresKnown): sent
 * before, a read would go without `images` and its answer without its pictures. An older Postbox, which sends none,
 * is known by its first other message (daemon-hello.mjs, featuresKnown), or, if it sends nothing, once FEATURES_WAIT_MS
 * has passed, and gets the call as before, without them.
 * @param {Broker} b @param {Tool} t @param {(type: string, body: Record<string, unknown>) => unknown} [send]
 */
export function sendTool(b, t, send = b.toPostbox) {
  if (!t.images || b.driverImages() !== undefined) return void send('tool', toolBody(b, t));
  const w = waitOf(b);
  w.calls.add(t);
  w.timer ??= b.timers.setTimeout(() => featuresKnown(b), FEATURES_WAIT_MS);
}

/** Each broker’s calls held for its driving Postbox’s `features`, and the wait for them (sendTool). @type {WeakMap<Broker, { calls: Set<Tool>, timer?: any }>} */
const waits = new WeakMap();
/** @param {Broker} b */
function waitOf(b) {
  let w = waits.get(b);
  if (!w) waits.set(b, (w = { calls: new Set() }));
  return w;
}

/** How long a call that may carry pictures waits for a welcomed Postbox’s `features` (sendTool). */
export const FEATURES_WAIT_MS = 2000;

/** The broker closes: its wait for `features` ends, and the calls it held are left for the next daemon. @param {Broker} b */
export function endFeaturesWait(b) {
  const w = waits.get(b);
  waits.delete(b);
  if (w?.timer) b.timers.clearTimeout(w.timer);
}

/** The driving Postbox’s `features` are known, or waited for: each call held for them goes now, with `images` where both take them. @param {Broker} b */
export function featuresKnown(b) {
  const w = waits.get(b);
  if (!w) return;
  waits.delete(b);
  if (w.timer) b.timers.clearTimeout(w.timer);
  for (const t of w.calls) if (!settled(t) && !t.replied && !t.offline && !otherDriver(b, t.turn)) b.toPostbox('tool', toolBody(b, t));
}

/**
 * What a call’s answer says in place of the line that says its pictures follow, when it goes without them (#2581):
 * given again after the shim lost its connection or the daemon restarted (again), whose kept answer is text only and
 * whose first delivery may never have reached the agent, or to a connection of its shim that doesn’t take pictures.
 * Each says which are missing and the read that returns them. @param {string[]} names @param {unknown} id  the item read,
 * or the app view_app was asked for (app) @param {{ again: boolean, app?: boolean }} o
 */
export const replayNote = (names, id, { again, app }) => {
  if (app) return appNote(names, id, again);
  const read = typeof id === 'string' ? `read_message { id: "${id}" }` : 'read_message';
  // Postbox counts a read’s pictures as given once it answers (designs/architecture/review-pictures.md, “The record”), so only naming them gives them again.
  const named = typeof id === 'string' ? `read_message { id: "${id}", pictures: ${JSON.stringify(names)} }` : 'read_message with pictures naming them';
  return again
    ? `[Postbox] This answer is given again without its pictures (${names.join(', ')}): they went only with its first delivery, which may not have reached you. ${named} returns them with its answer.`
    : `[Postbox] This answer came without its pictures (${names.join(', ')}): this connection to Postbox on the host doesn’t carry pictures in a tool’s answer. ${read} again says how they reach you.`;
};

/** replayNote for view_app, which takes its picture anew at each call. @param {string[]} names @param {unknown} id @param {boolean} again */
const appNote = (names, id, again) =>
  again
    ? `[Postbox] This answer is given again without its picture (${names.join(', ')}), which went only with its first delivery. view_app { appId: ${JSON.stringify(id)} } takes it again.`
    : `[Postbox] This answer came without its picture (${names.join(', ')}): this connection to Postbox on the host doesn’t carry pictures in a tool’s answer.`;

/**
 * A read’s answer without its pictures (replayNote): its line that says they follow (givenLines in
 * server/review-picture-reads.mjs) is replaced, so no text says they follow when none do. It’s the last such line:
 * Postbox’s notes follow the review’s own text (answerWith there), so a line the draft quotes comes before it and
 * stays as it was written.
 * @param {string} text @param {string[]} names @param {unknown} id @param {{ again: boolean, app?: boolean }} o
 */
export function withoutPictures(text, names, id, o) {
  const note = replayNote(names, id, o);
  const lines = String(text).split('\n');
  const at = lines.findLastIndex((l) => PICTURES_FOLLOW.test(l));
  if (at >= 0) {
    lines[at] = note;
    return cutText(lines.join('\n'), REMOTE_LIMITS.replyChars);
  }
  return cutText(String(text), REMOTE_LIMITS.replyChars - note.length - 2) + `\n\n${note}`;
}
