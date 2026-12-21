// What the modules of a remote turn’s life on the laptop share (#120, server/remote/turns.mjs): its timings and
// limits, the shapes of a live turn and of a stop Postbox waits on, and the small helpers each of them uses.

import { message as protocolMessage } from '../../shared/remote-protocol.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */

/** How often running remote turns are checked for a stall, and sign-in waits for their check. */
export const TICK_MS = 30_000;
/** How long changes to the conversation gather before they go to the host as snapshot-items. */
export const SNAPSHOT_FLUSH_MS = 1000;
/** How often an acked offset is written to the session, at most; the turn’s end always writes it. */
export const OFFSET_SAVE_MS = 5000;
/** How often a turn waiting on the host’s sign-in runs signInCheck, besides when the host comes back. */
export const SIGN_IN_RECHECK_MS = 5 * 60_000;
/** Resumes in a row Postbox starts on its own after Interrupted, before it waits for the person. */
export const AUTO_RESUMES = 3;
export const KEPT_REPLY_CHARS = 2000;
/** Messages held for a turn being attached after a restart, at most. */
export const EARLY_MESSAGES = 500;

/** What the laptop says to a call from a stopped turn (server/mcp.mjs), word for word. */
export const STOPPED_TEXT = 'This call came from an agent turn that was stopped or has ended, so Postbox didn’t run it.';

/** What a card says when the host ended its prompt but couldn’t record that. */
export const ENDED_TEXT = 'The host ended this prompt but couldn’t record it, so it can’t be answered any more.';
/** States in which a session’s remote turn is still on the host as far as Postbox knows. */
export const ON_HOST = new Set(['running', 'waiting', 'lost']);
/** @param {string} turn @param {string} id */
export const key = (turn, id) => `${turn}\n${id}`;
/** @param {number} at */
export const clock = (at) => new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * One running remote turn: the runtime’s turn (`rt`) and the host turns it ran as.
 * @typedef {{ sessionId: string, hostId: string, rt: any, link: any, hostTurns: Set<string>, current: string | null,
 *   work: string, signInError: Record<string, unknown> | null, backgroundTasks: string | null,
 *   background: { tasks: Map<string, { since: number, name: string }> } | null, resultSent: boolean, subagentAt: number, lastEvent: number, signIn: boolean,
 *   exit: { code: number | null, signal: string | null } | null | undefined, unkilled?: boolean, silent?: boolean, hung: { at: number, text: string } | null,
 *   offset: number, offsetSaved: number, attach: boolean, started: boolean, startSent: boolean, resent?: boolean, origin: any,
 *   replay: { done: Promise<unknown>, end: () => void } | null,
 *   ceilings: Map<unknown, { at: Promise<unknown>, timer: any, holds: number }>, step?: (s: Record<string, unknown>) => void,
 *   snapshotThreads?: string }} Live
 *   exit: the current host turn’s, from `ended` (null: interrupted), undefined until then; unkilled: that `ended` said
 *   its process may still run there (#872); silent: it printed nothing to stdout (#1217); started: the daemon said
 *   `started` (or turn-exists) for it, or it’s attached; startSent: its `start` was written to a connected link;
 *   resent: its host turn is one whose start wasn’t confirmed before a restart, started again (#2088);
 *   origin: what it was asked, as se.remoteTurn.origin keeps it (turns-origin.mjs), once prepare has it; replay: its
 *   stream is being read up to where the host has it (turns-replay.mjs); ceilings: the most each prompt waiting for
 *   that read waits, by its claim (turns-replay.mjs, replayCeiling); step: adds a step to the turn, from its context;
 *   snapshotThreads: the conversation’s threads its host was last sent in full (turns-snapshot.mjs, flushSnapshots)
 */

/**
 * A stop Postbox is waiting on. unconfirmed: its start was written but never confirmed, so a welcome that doesn’t list
 * it may have come before the start reached the daemon (server/remote/turns.mjs, the header). personaId: whose turn it
 * is, kept here because deleting a persona deletes its sessions first, while the turn may still run on the host (#1680).
 * kept: its session is gone, so it’s in its host’s record (hostStops) until confirmed, and sessionId may be null (#1796).
 * at, byPerson, resent: when it was asked, whether by the person’s Stop, and whether it went again once its host hadn’t
 * confirmed it in time (turns-stops.mjs, checkStops, #2081).
 * @typedef {{ sessionId: string | null, hostId: string, waiters: (() => void)[], unconfirmed: boolean, personaId?: string, kept?: boolean,
 *   at: number, byPerson: boolean, resent: boolean }} Stop
 */

/** The line a resumed turn starts with (the design, “Resuming says why”). @param {string} why @param {string} host */
export function whyLine(why, host) {
  return why === 'signin'
    ? `[Postbox] Your last turn on ${host} stopped before it finished, because the sign-in on that host had run out. It wasn’t this message that stopped it.`
    : `[Postbox] Your last turn on ${host} was interrupted before it finished: its process on the host ended without a result, as when the host restarts. It wasn’t this message that stopped it.`;
}

/**
 * The session as written, what is held behind a commit included, for a read that decides a write (#623;
 * designs/508/601-held-view.md, “a read that decides a write reads pending”). A read whose result leaves the process,
 * a snapshot sent to the host, a prompt, the page, reads the published session instead.
 * @param {RemoteTurns} rts @param {string} sessionId
 */
export function remoteOf(rts, sessionId) {
  return rts.rt.store.pending.session(sessionId) ?? null;
}

/** Every session as written, for a sweep that decides writes (remoteOf). @param {RemoteTurns} rts @returns {any[]} */
export function remotes(rts) {
  return Object.values(rts.rt.store.pending.sessions());
}

/**
 * Patches the session’s remoteTurn, merged into the pending one, so a field a write held behind a commit left isn’t
 * overwritten (#623). `patch` is the fields to set, or a function of the pending remoteTurn that returns them, for a
 * field built from the turn’s own (its stops, its resume count). A session with no remoteTurn isn’t written. The kept
 * replies aren’t the turn’s: keepReply writes them.
 * @param {RemoteTurns} rts @param {string} sessionId @param {Record<string, any> | ((r: any) => Record<string, any>)} patch
 */
export function updateRemote(rts, sessionId, patch) {
  if (!remoteOf(rts, sessionId)?.remoteTurn) return;
  rts.rt.sessions.update(sessionId, (se) => ({ remoteTurn: { ...se.remoteTurn, ...(typeof patch === 'function' ? patch(se.remoteTurn) : patch) } }));
}

/**
 * The replies a session keeps for its host turns’ repeats (#439), newest last. They’re a field of the session of their
 * own, remoteReplies, beside the turn rather than in it, so a write of the turn’s offset, state or stops doesn’t log the
 * whole list again (#2083). A session a Postbox from before that wrote keeps them in its remoteTurn.
 * @param {any} se  the session as written (remoteOf)
 * @returns {{ turn: string, id: string, ok: boolean, text: string }[]}
 */
export function keptReplies(se) {
  return se?.remoteReplies ?? se?.remoteTurn?.replies ?? [];
}

/**
 * Keeps a tool call’s reply on the session, the newest KEPT_REPLIES of them, with an event that carries only this reply
 * (session.reply, shared/state-replies.mjs), so the log doesn’t take the whole list again with each one (#2083). It’s
 * added to the list as written, a held one included (#623). A remoteTurn that still holds the list (keptReplies) gives
 * it up first, in one patch, so it’s moved once. A session with no remoteTurn isn’t written, as updateRemote.
 * @param {RemoteTurns} rts @param {string} sessionId @param {{ turn: string, id: string, ok: boolean, text: string }} kept
 */
export function keepReply(rts, sessionId, kept) {
  const se = remoteOf(rts, sessionId);
  if (!se?.remoteTurn) return;
  if (se.remoteTurn.replies) rts.rt.sessions.update(sessionId, (s) => ({ remoteReplies: keptReplies(s), remoteTurn: withoutReplies(s.remoteTurn) }));
  rts.rt.store.emit('session.reply', { id: sessionId, reply: kept });
}

/** A remoteTurn without the replies a Postbox from before #2083 kept in it. @param {any} remoteTurn */
function withoutReplies(remoteTurn) {
  const { replies: _moved, ...rest } = remoteTurn;
  return rest;
}

/** How many ended host turns Postbox remembers the agent of, for their late calls (#612). */
const ENDED_KEPT = 200;

/** A host turn ended or was stopped here: a call it sends late still finds its agent. @param {RemoteTurns} rts @param {string} turn @param {string} sessionId */
export function rememberEnded(rts, turn, sessionId) {
  rts.endedTurns.delete(turn);
  rts.endedTurns.set(turn, sessionId);
  for (const oldest of rts.endedTurns.keys()) {
    if (rts.endedTurns.size <= ENDED_KEPT) break;
    rts.endedTurns.delete(oldest);
  }
}

/** The session a host turn is (or was last) of. @param {RemoteTurns} rts @param {string} turn */
export function sessionOfTurn(rts, turn) {
  // As written: what it finds decides the writes that follow, so a turn recorded behind a held commit is found (#1896).
  const live = rts.byTurn.get(turn);
  if (live) return remoteOf(rts, live.sessionId);
  const id = rts.restoring.get(turn) ?? rts.endedTurns.get(turn);
  if (id) return remoteOf(rts, id);
  return remotes(rts).find((se) => se.remoteTurn?.turn === turn) ?? null;
}

/**
 * Whether Postbox knows nothing of a host turn: it isn’t running, ended, being attached or being stopped here, so it
 * may be another Postbox’s (#612). `se` is what sessionOfTurn found for it.
 * @param {RemoteTurns} rts @param {any} se @param {string} turn
 */
export const unowned = (rts, se, turn) => !se && !rts.byTurn.has(turn) && !rts.stopping.has(turn);

/**
 * Whether a live turn’s current host turn may be on the host: its start was written to a connected link, the daemon
 * confirmed it, or it was there already (attached).
 * @param {Live} live
 */
export function mayBeOnHost(live) {
  return live.startSent || live.started || live.attach;
}

/** Whether a live turn’s current start was written but never confirmed. @param {Live} live */
export function unconfirmed(live) {
  return live.startSent && !live.started;
}

/** @param {string} message @param {{ state: string, hostId: string }} remote */
export function remoteError(message, remote) {
  return Object.assign(new Error(message), { userMessage: message, remote });
}

export function abortError() {
  return Object.assign(new Error('Stopped by you.'), { name: 'AbortError' });
}

/** Whether a host status says it’s connected. @param {any} st */
export function isBack(st) {
  return st?.state === 'connected';
}

/**
 * Sends one postbox-to-daemon message, built (and checked) here; false if it wasn’t valid or there’s no session.
 * @param {any} link @param {string} type @param {Record<string, unknown>} body
 */
export function send(link, type, body) {
  let msg;
  try {
    msg = protocolMessage('postbox-to-daemon', type, body);
  } catch (e) {
    console.error(`Postbox couldn’t send ${type} to the host: ${e.message}`);
    return false;
  }
  return link?.send?.(msg) === true;
}
