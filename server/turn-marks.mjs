// What a turn’s items carry of what it was asked: the request, for Retry (#151), what woke it, for the sender line
// (#135), and the lint mark. A turn continued on a host (#120) carries what the turn it continues was asked
// (server/remote/turns-origin.mjs), so it reads as that turn did.

import { PERSON } from './entry-starts.mjs';
import { answeredAlready, httpError, retiredError } from './helpers.mjs';
import { keptMessage, readRef } from './remote/turns-origin.mjs';

/**
 * What a turn was asked, kept on its failed reply so Retry sends it again as it was, with its own kind (#151): a wake
 * is asked again as a wake, and an agent’s or Postbox’s turn never comes back as the person’s. A continued
 * turn’s request too large to keep inline is a ref to it in Postbox’s store, with its kind, and one that couldn’t be
 * kept is lost (server/remote/turns-origin.mjs): askedAgain reads the one back and refuses the other. Null when
 * there’s nothing to send again: a turn attached again with no record of it, whose message only names the host turn,
 * or one the CLI started itself, which was asked nothing and is marked so (`cli`).
 * @param {any} turn
 */
export const askedOf = ({ kind, backTo, asked }) => {
  // A turn the CLI started itself (a job’s end, a Monitor event) was asked nothing (`asked: null`, live-process.mjs’s
  // cliTurn): it says so, and Retry refuses it rather than reading it as a reply from before #151 and sending the
  // person’s last message again, which would run their work again (#1975, found in review of #2188).
  if (kind === 'cli') return { cli: true };
  const { message, messageRef, lost, summarizeTo } = asked ?? {};
  // A turn that took no entries keeps whom its reply goes back to (#1541): a retry sends no entries to read it from.
  const to = { summarizeTo: summarizeTo ?? null, ...(backTo?.length ? { backTo } : {}) };
  if (messageRef) return { messageRef, kind, ...to };
  if (lost === true) return { lost: true, ...to };
  return !message || typeof message.attach === 'string' ? null : { message, ...to };
};

/** Retry’s refusal of a turn Claude Code started itself, for its background work: no one asked it anything. */
export const CLI_STARTED = 'Claude Code started this turn itself, for its background work, so there’s nothing to send again.';

/** Retry’s refusal of a request that was kept and can’t be read back. */
const lostError = () =>
  httpError(409, 'Postbox couldn’t recover the request this reply answered, so Retry can’t send it again exactly. Send it again yourself to carry on.');

/**
 * What Retry sends again for a failed reply, handed to send: what it was asked (askedOf), a request kept in Postbox’s
 * store read back first, and for a reply from before #151, which kept nothing, the person’s last message, the best
 * guess. A request that was kept but can’t be read back exactly is refused, and nothing is sent in its place.
 * Returns what send does, or for one read back, a promise of it.
 * @param {any} rt @param {string} threadId @param {any} it  the failed reply
 * @param {(asked: { message: any, summarizeTo: string|null, backTo?: string[] }) => void} sendNow
 */
export function askedAgain(rt, threadId, it, sendNow) {
  // Checked before send marks the reply retried: a session retired (or gone) while a kept request was read would
  // otherwise use up the Retry with no turn started, since deliver refuses it only after.
  const send = (/** @type {any} */ asked) => {
    const sessions = rt.s?.sessions ?? {};
    const se = Object.hasOwn(sessions, it.sessionId) ? sessions[it.sessionId] : null;
    if (!se) throw httpError(409, 'The agent this reply was from isn’t in the conversation any more, so Retry can’t send it again.');
    if (se.retiredFork) throw retiredError(se);
    return sendNow(asked);
  };
  const a = it.asked;
  if (a?.cli === true) throw httpError(409, CLI_STARTED);
  if (!a) {
    const prior = [...rt.store.items(threadId)].reverse().find((/** @type {any} */ x) => x.kind === 'user' && x.at <= it.at);
    return send({ message: { kind: 'user', text: prior?.text ?? '', attachments: prior?.attachments ?? [] }, summarizeTo: null });
  }
  if (a.lost === true) throw lostError();
  if (a.messageRef === undefined) return send(a);
  const ref = readRef(a.messageRef);
  if (!ref) throw lostError();
  return keptMessage(rt.blobs, ref, a.kind).then((message) => {
    if (!message) throw lostError();
    // A second Retry that came while this one read: a repeat, which the page shows no error for (#2003).
    const now = rt.store.item(threadId, it.id)?.status;
    if (now === 'retried') throw answeredAlready('That reply is already being retried.');
    if (now !== 'failed') throw httpError(409, 'Only a failed reply can be retried.');
    return send({ message, summarizeTo: a.summarizeTo ?? null, backTo: a.backTo });
  });
}

/**
 * What woke a turn, on each item it shows, for its sender line (#135): another agent, with a message, or with its
 * answer to one (endTurn sends that with saidIn, where it answered); or a wake it scheduled. A continued turn shows
 * what woke the turn it continues.
 * @param {any} turn
 */
export const wokeOf = (turn) => {
  if (turn?.origin) return turn.origin.woke ? { woke: turn.origin.woke } : {};
  const asked = turn?.asked?.message;
  // An input’s plain parts say who woke the agent, as a batch’s did (turns.mjs).
  const m = asked?.as ? { ...asked.as, saidIn: asked.saidIn } : asked;
  if (m?.kind === 'wake') return { woke: { scheduled: true } };
  return m?.kind === 'agent' ? { woke: { by: String(m.from ?? '').replace(/^@/, ''), ...(m.saidIn ? { reply: true, in: m.saidIn } : {}) } } : {};
};

/**
 * Whether the person asked for a turn: it took something of theirs, a message, an answer, a command or a click in an
 * app. One another agent started, the agent’s own wake, Postbox’s word to it, or the CLI itself didn’t. A continued
 * turn is as the turn it continues. @param {any} turn
 */
export function personAsked(turn) {
  if (!turn) return true;
  if (turn.kind === 'cli' || wokeOf(turn).woke) return false;
  const m = turn.asked?.message;
  return Array.isArray(m?.entries) ? m.entries.some((/** @type {any} */ e) => PERSON.has(e.source)) : m?.kind !== 'notice' && m?.kind !== 'lint';
}

/** What each reply of a turn carries: what woke it, and that a reply to a lint message isn’t linted again, by the turn or by the browser’s diagram check. @param {any} turn */
export const replyMarks = (turn) => ({
  ...(turn.kind === 'lint' ? { lintReply: true } : {}),
  ...(turn.promptFirst ? { promptFirst: turn.promptFirst } : {}),
  ...wokeOf(turn),
});
