// What the checks read of Postbox’s events (tools/uat/room-checks.mjs): items as they’re added, patched and moved, and
// sessions’ states and background jobs; and what the run’s ATIF trajectories read besides (tools/atif.mjs). The UAT’s
// history (tools/uat/history.mjs) keeps events cut this way, from the event stream or the data folder’s log, so the
// checks read the same thing from either.

import { EVENTS, patchSession } from '../../shared/state.mjs';
import { WORK_KINDS } from '../atif-calls.mjs';

/**
 * An event’s place in a run’s history, for comparing two: by its recording epoch, then its seq. After a restart or a
 * Retry the store numbers events from lower again, and the recorder tags each later one with its epoch
 * (tools/uat/history.mjs, streamRecorder), so a bare seq can put a later event first. @param {{ seq?: number, epoch?: number } | null | undefined} e
 */
export const placeOf = (e) => (e?.epoch ?? 0) * 2 ** 40 + (e?.seq ?? 0);

/**
 * The event, cut to what the checks read, or null for one they don’t (streamed text, apps, glossary…). A session.patch
 * (designs/508, “Store events”) is kept as the whole session it leaves, so the checks read sessions as they always
 * did: sessions holds each session as the events so far left it, by id. A patch for a session that isn’t there (a
 * stream that started after the session existed) is dropped, as the reducer drops it, rather than kept as a session
 * built from the patch alone, which blockHistory would misread: seed sessions from the state or a snapshot first.
 * A type the page may not see is never kept (designs/architecture/security-boundaries.md, “What reaches the browser”).
 * @param {number} seq @param {string} type @param {any} data @param {Map<string, any>} [sessions] @param {typeof EVENTS} [events]
 */
export function keepEvent(seq, type, data, sessions = new Map(), events = EVENTS) {
  if (!(Object.hasOwn(events, type) && events[type].public)) return null;
  if (type === 'session.patch' && data?.id) {
    const was = sessions.get(data.id);
    return was ? keepEvent(seq, 'session', patchSession(was, data), sessions, events) : null;
  }
  // An item brought to the newest point (item.move) carries its update as a patch: a block’s new revision (#213).
  if (type === 'item.add' || type === 'item.patch' || type === 'item.move') return { seq, type, data };
  // A run clock’s events, a reply’s words as they’re stored, each inbox’s entries (what reached each agent), and the
  // work ledger’s turns, with their tokens and cost, and calls, with their arguments: the run’s ATIF trajectories read
  // them (tools/atif.mjs).
  if (type.startsWith('clock.') || type === 'item.text' || type.startsWith('entry.')) return { seq, type, data };
  if (type === 'work.add' && WORK_KINDS.has(data?.entry?.kind)) return { seq, type, data };
  if (type === 'work.patch') {
    if (data && Object.hasOwn(data, 'prior')) {
      const { prior: _prior, ...rest } = data;
      return { seq, type, data: rest };
    }
    return { seq, type, data };
  }
  // A session event holds the whole session; the checks read only its state, and finishedAt, which a turn clears. The
  // triggers (tools/uat/triggers.mjs) also read Stop’s question about background jobs, and the jobs themselves (#126),
  // when the session has them.
  if (type === 'session' && data?.id) {
    sessions.set(data.id, data);
    return {
      seq,
      type,
      data: {
        id: data.id,
        state: data.state ?? null,
        finishedAt: data.finishedAt ?? null,
        updatedAt: data.updatedAt ?? null,
        // The session’s catch-up marker, when the event carries it: marker-before-output reads where it moved (#508).
        ...(Object.hasOwn(data, 'seenItem') ? { seenItem: data.seenItem ?? null } : {}),
        ...(Object.hasOwn(data, 'stopAsk') ? { stopAsk: data.stopAsk ? { at: data.stopAsk.at ?? null, jobs: data.stopAsk.jobs ?? null } : null } : {}),
        ...(Array.isArray(data.jobs) ? { jobs: data.jobs.slice(0, 50).map(jobOf) } : {}),
        // The session’s latest turn, which each turn’s start sets: the run’s bound counts turns by it (run-bound.mjs).
        ...(typeof data.lastTurnId === 'string' ? { lastTurnId: data.lastTurnId } : {}),
        // Who the agent is, when the session has it, for the evidence of a check that names the agent; and its
        // conversation and backend, for its ATIF trajectory (tools/atif.mjs).
        ...(typeof data.handle === 'string' ? { handle: data.handle } : {}),
        ...(typeof data.threadId === 'string' ? { threadId: data.threadId } : {}),
        ...(typeof data.backend === 'string' ? { backend: data.backend } : {}),
        // The model and effort its backend reported for its latest turn (ctx.reported, server/turn-context.mjs): the
        // backend-switch scenarios’ triggers read them (tools/uat/switch-facts.mjs, #1315).
        ...(typeof data.lastModel === 'string' ? { lastModel: data.lastModel } : {}),
        ...(typeof data.lastEffort === 'string' ? { lastEffort: data.lastEffort } : {}),
        ...(Object.hasOwn(data, 'needs') ? { needs: needOf(data.needs) } : {}),
        // A turn on a remote host (#120): which host, its turn there, and Postbox’s own turn, for the host-mode checks.
        ...(data.remoteTurn?.turn ? { remoteTurn: remoteOf(data.remoteTurn) } : {}),
      },
    };
  }
  return null;
}

/** A session’s remote turn, cut to what the checks read (tools/uat/remote-facts.mjs). */
const remoteOf = (r) => ({ hostId: r.hostId ?? null, turn: r.turn, rtTurn: r.rtTurn ?? null, state: r.state ?? null });

/** A background job, cut to what the triggers read. */
const jobOf = (j) => ({ id: String(j?.id ?? ''), state: j?.state ?? null, kept: j?.kept === true, turnId: j?.turnId ?? null });

/** A session's need as a run's history keeps it: its kind and card, never its text (#366). @param {any} needs */
function needOf(needs) {
  if (!needs) return null;
  return { kind: needs.kind ?? null, itemId: needs.itemId ?? null };
}
