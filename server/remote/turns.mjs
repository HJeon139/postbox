// A remote turn’s life on the laptop (#120, the plan’s L5): what the runtime does for an agent whose persona runs on
// a host (persona.remote.hostId), between its adapter and the host’s daemon. The design is designs/architecture/remote-hosts.md, “Remote
// hosts” (“Turn states”, “Permission prompts while nobody is connected”, “Postbox’s tools on the host”); D2 decided
// when a turn resumes on its own. server/runtime.mjs builds it as rt.remote, and a turn’s modules call it as the turn
// starts, asks, ends or stops (server/turn-run.mjs, turn-context.mjs, turn-finish.mjs, turn-stop.mjs); the runtime owns
// everything else.
//
// - Before the adapter starts, the host has its welcome (the host manager’s ensureWelcome), and the runtime allocates
//   the host turn’s ID and keeps it on the session as se.remoteTurn = { hostId, turn, offset, ... }, so it survives a
//   restart. The conversation snapshot goes before the adapter’s `start` (the reading tools never find it missing),
//   again in full at each welcome, and as snapshot-items while the turn runs. An adapter that needs a second host turn
//   in one deliver gets it from ctx.remote.nextTurn(), which does the same for the new ID. The host is needed
//   (need(hostId, 'turn')) while any of its turns runs, so its link reconnects while one does.
// - The daemon’s `tool` and `prompt` are applied as the laptop’s MCP server applies a call (server/mcp.mjs): the same
//   tools, from toolsFor, and the same permission card, from requestPermission. Each is an identity, (turn, id), which
//   the daemon sends again after every hello until Postbox has answered it: a queued tool’s reply is kept on the
//   session, and a prompt’s answer on its card, so a repeat gets the same answer and is never applied twice.
// - A prompt nobody can answer any more (`prompt-expired`: the host’s permissionWaitMax, or the harness canceled the
//   call) marks its card expired or canceled. One the person already answered keeps its answer: the expiry raced the
//   answer, and the card says what the person chose. `error { re: 'prompt-expired', id }` is the daemon saying it couldn’t
//   write an expiry down: the card is marked ended.
// - Turn states, on se.remoteTurn.state: running, waiting (a card is open), hung, signin, interrupted, lost (the link
//   gave up while it ran: it’s attached again when the host is back) and done. Hung is no stdout line for the host’s
//   stallTimeout with no card open and, for an adapter whose sign of work is an open tool call
//   (capabilities.remote.work), no step running; time while the link is down doesn’t count. A hung turn is stopped
//   (the daemon sends SIGINT, then SIGKILL), and says so with the last line’s time.
// - Resuming (D2): after Interrupted, the turn resumes on its own once the host is back, with
//   ctx.remote.resumeInterrupted: not while its agent’s backend isn’t registered here (#909), and never for one whose
//   process there may still run (resume.unkilled: killed and still there, #872, or left to end on its own after a
//   restart, #909), which waits for the person. After Sign-in needed, only when the host’s signInCheck passes, and
//   with no check it waits for the person (resume()). Either way the resumed turn starts with a line saying why the
//   last one stopped.
//   Before a new turn on a host with a signInCheck, the check runs, and a failure is a warning, not a refusal.
// - After a Postbox restart, a turn that was running is attached again (ctx.remote.attach) once the host’s welcome
//   lists it, and replayed from the start into a fresh mapper; the partial reply from before is marked replaced. One
//   the welcome doesn’t list is Interrupted, and so is one whose agent moved off the host or whose backend isn’t
//   registered here (#874, #909). One the welcome lists as running there, or as interrupted with its process unkilled
//   (#872), is asked to stop, and the person’s Resume on that host waits until the daemon confirms it (#965).
// - A turn attached again, or resumed, is delivered as a notice, but ends as the turn it continues would have: its
//   kind, thread, summary target, sender line and request for Retry are kept with it (se.remoteTurn.origin, written
//   when it starts), and checked when they’re read back (turns-origin.mjs).
// - A turn Postbox asked its host to stop (Stop, delete, removing the host, or one that ended here with its
//   runner maybe still there) may run on until the daemon says it’s over: its `ended`, a no-turn answer to the stop, or
//   a welcome that doesn’t list it running. Until then it’s kept on the session (remoteTurn.stopping, so a restart asks
//   again), the host is needed, so its link reconnects, and the stop goes again at each welcome. A turn given up
//   without its own Stop is in state `stopping` meanwhile, never `done`. Removing a host waits for these
//   (confirmStops), and renaming one refuses while any is left (busyOn).
// - A dropped channel and the one after it run on their own on the daemon, so a `start` written just before a drop may
//   still reach it, or be under way there, when the stop on the new channel comes. The daemon answers that stop once
//   it knows the turn won’t run: no-turn means it never will, since a start for a turn it was asked to stop first is
//   refused (turn-stopped, shared/remote-protocol.mjs). A welcome that doesn’t list such a turn, whose start was
//   written and never confirmed (no `started` or turn-exists; remoteTurn.stopping’s `unconfirmed`), says nothing yet:
//   the stop goes again, and its answer decides.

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
   * Tells Running whether a session’s turn on its host, from before a restart or after its link gave up, waits for the
   * host’s welcome to be attached again (#1135). The agent is idle here meanwhile, but a message for it waits in the
   * queue, as for a busy one: a new turn would run on the host beside the one about to be attached. Only while the
   * agent still runs on that host: once it’s moved off, that turn can’t be attached (reattach), and a message goes
   * where the agent runs now; moved back before the attach, it waits again. Called wherever `restoring` changes, and
   * when the agent’s persona is written (personas.mjs). It reads the session and the persona as written, held
   * behind a commit or not, so every caller sees a move the moment updatePersona makes it.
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
