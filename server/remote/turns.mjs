// A remote turn’s life on the laptop (#120): what the runtime does for an agent whose persona runs on a host
// (persona.remote.hostId), between its adapter and the host’s daemon, built as rt.remote. The design is
// designs/architecture/remote-hosts.md, “Turn states”, “Permission prompts while nobody is connected” and “Postbox’s
// tools on the host: a stdio shim”. A tool call or a prompt is an identity, (turn, id), which the daemon sends again
// after every hello until Postbox has answered it. A prompt’s answer is kept on its card and a writing tool’s reply on
// the session, so their repeats get that answer and aren’t applied twice; a reading tool’s repeat runs again
// (turns-tools.mjs, REPEATABLE).

import { recheckChild } from '../child-recheck.mjs';
import { hostOf } from './placement.mjs';
import { ended, stopped } from './turns-end.mjs';
import { dropJobs, hostGone, JOBS_POLL_MS, stopHostJob, watchJobs } from './turns-jobs.mjs';
import { callsIn, onConnected, onHostMessage } from './turns-messages.mjs';
import { ask } from './turns-prompts.mjs';
import { cancel, keepsCard, restore } from './turns-restore.mjs';
import { comesBack, onHostStatus, resume, tick } from './turns-resume.mjs';
import { ON_HOST, remotes, TICK_MS } from './turns-shared.mjs';
import { flushSnapshots, onStoreEvent } from './turns-snapshot.mjs';
import { checkStalls } from './turns-stalls.mjs';
import { begin, leaveMoved, prepare } from './turns-start.mjs';
import { busyOn, confirmStops, keepStops } from './turns-stops.mjs';

export { AUTO_RESUMES, OFFSET_SAVE_MS, SIGN_IN_RECHECK_MS, SNAPSHOT_FLUSH_MS, STOPPED_TEXT, TICK_MS, whyLine } from './turns-shared.mjs';

/** @typedef {import('./hosts.mjs').HostManager} HostManager */
/** @typedef {import('./turns-shared.mjs').Live} Live */
/** @typedef {import('./turns-shared.mjs').Stop} Stop */

/**
 * The remote turns’ state, which the functions in server/remote/turns-*.mjs take first (as `rts`). The runtime, tests
 * and the host’s messages reach them through the methods below.
 */
export class RemoteTurns {
  /**
   * @param {any} rt  the Runtime
   * @param {{ hosts?: HostManager | null, now?: () => number, setTimer?: (fn: () => void, ms: number) => any,
   *   clearTimer?: (t: any) => void, tickMs?: number, jobsPollMs?: number }} [o]  now and the timers are for tests
   */
  constructor(rt, { hosts = null, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, tickMs = TICK_MS, jobsPollMs = JOBS_POLL_MS } = {}) {
    this.rt = rt;
    this.hosts = hosts;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    /** @type {Map<string, Live>} sessionId → its running remote turn */
    this.live = new Map();
    /** @type {Map<string, Live>} host turn → the live turn it belongs to */
    this.byTurn = new Map();
    /** @type {Map<string, string>} host turn → session, for a turn being attached after a restart */
    this.restoring = new Map();
    /** @type {Map<string, any[]>} what came for a turn being attached, before its attach started */
    this.early = new Map();
    /**
     * @type {Map<string, { hostId: string, turn: string }>} session → a host turn whose start the host never
     * confirmed before a restart (#2088): the session’s next host turn there takes its ID, so a start that did arrive
     * is turn-exists and attaches, and one that didn’t runs once (startAgain, turns-resume.mjs)
     */
    this.startAgain = new Map();
    /** @type {Map<string, string>} host turn → session, for the last turns that ended here (#612): a late call’s agent */
    this.endedTurns = new Map();
    /** @type {Map<string, { refs: number, link: any, off: () => void }>} hosts Postbox needs now, with its listeners */
    this.needed = new Map();
    /** @type {Set<string>} tool calls being applied, (turn, id) */
    this.applying = new Set();
    /** @type {Map<string, Set<Promise<any>>>} session → its host turn’s queued calls being applied, which that turn’s end waits for */
    this.calls = new Map();
    /** @type {Set<string>} prompts that ended on the host, (turn, id): an answer for one isn’t sent */
    this.endedPrompts = new Set();
    /** @type {Map<string, { full: boolean, items: Map<string, Set<string>> }>} sessionId → snapshot changes to send */
    this.dirty = new Map();
    /** @type {any} */
    this.flushTimer = null;
    /** @type {Map<string, number>} sessionId → when its sign-in wait last ran the host’s check */
    this.checkedAt = new Map();
    /** @type {Map<string, Stop>} host turn → a stop not yet confirmed */
    this.stopping = new Map();
    /** @type {Set<(hostId: string) => void>} told the host when a stop there is confirmed (#1680) */
    this.stopsEnded = new Set();
    /** @type {Set<string>} hosts needed for a background job a turn left running there (turns-jobs.mjs) */
    this.jobHosts = new Set();
    /** @type {any} */
    this.jobTimer = null;
    this.jobsPollMs = jobsPollMs;
    this.closed = false;
    this.unsubscribe = rt.store.subscribe((/** @type {any} */ ev) => onStoreEvent(this, ev));
    // A removed session’s stops still waiting on a host outlive it in the host’s record (#1796). The bus has no off(),
    // so this stays for the runtime’s life, which one RemoteTurns has; a second one only walks its own stops.
    rt.bus?.on('session.removing', (/** @type {{ id: string }} */ { id }) => keepStops(this, id));
    // The manager emits 'status' with (hostId, status) when a host’s connection changes.
    this.onStatus = (/** @type {string} */ hostId, /** @type {any} */ status) => onHostStatus(this, hostId, status);
    hosts?.on?.('status', this.onStatus);
    this.tickTimer = hosts ? setInterval(() => this.tick(), tickMs) : null;
    this.tickTimer?.unref?.();
  }

  /**
   * Tells Running whether a session’s turn on its host waits to be attached again, so a message for its agent waits in
   * the queue (#1135; designs/architecture/remote-hosts.md, “Turn states”). Called wherever `restoring` changes, and
   * when the agent’s persona is written; it reads both as written, held behind a commit or not, so every caller sees a
   * move the moment updatePersona makes it.
   * @param {string} sessionId
   */
  noteAttach(sessionId) {
    const se = this.rt.store.pending.session(sessionId);
    const r = se?.remoteTurn;
    const waits = Boolean(r?.turn) && this.restoring.get(r.turn) === sessionId && hostOf(this.rt.store.pending.persona(se.personaId)) === r.hostId;
    if (waits) this.rt.running.awaitAttach(sessionId, r.hostId);
    else if (this.rt.running.awaitsAttach(sessionId)) {
      this.rt.running.attached(sessionId);
      // Its wait held a child that failed: attached, its turn goes on; given up, it closes (child-recheck.mjs, #2548).
      recheckChild(this.rt, sessionId);
    }
  }

  /**
   * Notes again every session whose turn waits to be attached, or did: Retry installed another state, which may put an
   * agent back where a dropped move took it from (store-outage.mjs, watchStore).
   */
  noteAllAttach() {
    for (const id of new Set([...this.restoring.values(), ...this.rt.running.awaiting.keys()])) this.noteAttach(id);
  }

  /** Stops the timers and listeners, as Postbox shuts down. Turns go on on their hosts. */
  close() {
    this.closed = true;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.flushTimer) this.clearTimer(this.flushTimer);
    clearInterval(this.jobTimer);
    this.unsubscribe?.();
    this.hosts?.off?.('status', this.onStatus);
    for (const h of this.needed.values()) h.off();
    this.needed.clear();
  }

  /** Sessions with a turn on a host, running or being attached again (for removeHost). @param {string} hostId */
  sessionsOn(hostId) {
    // As written, so a turn recorded behind a held commit is among what removing the host stops (#1896).
    return remotes(this)
      .filter((se) => se.remoteTurn?.hostId === hostId && (this.live.has(se.id) || ON_HOST.has(se.remoteTurn.state)))
      .map((se) => se.id);
  }

  // Each of these is a function of server/remote/turns-*.mjs, named for it.

  /** @param {any} turn @param {string} hostId @param {any} adapter */
  begin(turn, hostId, adapter) {
    return begin(this, turn, hostId, adapter);
  }

  /** A turn starts on this computer: one its agent left on a host it moved off is let go (#1214). @param {string} sessionId */
  leaveMoved(sessionId) {
    leaveMoved(this, sessionId, null);
  }

  /** A host turn’s run, which ends once the calls its agent queued are in. @param {string} sessionId @param {any} run */
  async withCalls(sessionId, run) {
    try {
      return await run;
    } finally {
      await callsIn(this, sessionId);
    }
  }

  /** @param {any} turn @param {any} ctx @param {any} message */
  prepare(turn, ctx, message) {
    return prepare(this, turn, ctx, message);
  }

  /** @param {any} turn @param {any} req */
  ask(turn, req) {
    return ask(this, turn, req);
  }

  /** @param {any} turn @param {any} err */
  ended(turn, err) {
    return ended(this, turn, err);
  }

  /** @param {any} turn @param {{ by?: string, why?: string }} [o] */
  stopped(turn, o) {
    return stopped(this, turn, o);
  }

  restore() {
    return restore(this);
  }

  /** Whether its turn that ended on a host goes on without the person. @param {string} sessionId */
  comesBack(sessionId) {
    return comesBack(this, sessionId);
  }

  /** @param {string} sessionId */
  resume(sessionId) {
    return resume(this, sessionId);
  }

  /** A background job was left running on a host, or let go: its host is asked about it while it runs. */
  watchJobs() {
    return watchJobs(this);
  }

  /** @param {any} job */
  stopHostJob(job) {
    return stopHostJob(this, job);
  }

  /** @param {string[]} sessionIds */
  dropJobs(sessionIds) {
    return dropJobs(this, sessionIds);
  }

  /** @param {string} hostId */
  hostGone(hostId) {
    return hostGone(this, hostId);
  }

  /** @param {any} it */
  keepsCard(it) {
    return keepsCard(this, it);
  }

  /** @param {string} sessionId */
  cancel(sessionId) {
    return cancel(this, sessionId);
  }

  /** @param {string} hostId @param {number} waitMs */
  confirmStops(hostId, waitMs) {
    return confirmStops(this, hostId, waitMs);
  }

  /** @param {string} hostId */
  busyOn(hostId) {
    return busyOn(this, hostId);
  }

  tick() {
    return tick(this);
  }

  checkStalls() {
    return checkStalls(this);
  }

  flushSnapshots() {
    return flushSnapshots(this);
  }

  /** @param {string} hostId @param {any} m */
  onHostMessage(hostId, m) {
    return onHostMessage(this, hostId, m);
  }

  /** @param {string} hostId @param {any} [welcome] */
  onConnected(hostId, welcome) {
    return onConnected(this, hostId, welcome);
  }
}
