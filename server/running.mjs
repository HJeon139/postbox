// Which turns run now (designs/architecture/services.md, “Running”): the live turn per session, the stopped turns
// whose process hasn’t exited yet (#126), the sessions whose turn on a host, from before a restart or a link that gave
// up, waits to be attached again (#1135), and whether Postbox is shutting down. It depends on nothing. Only Turns
// writes it; until Turns is a service, Runtime keeps `turns` and `exiting` as getters onto its maps for the code that
// still takes the runtime.
//
// Its invariants, which a write that would break one throws for: at most one live turn per session; no turn starts
// while the session’s stopped one is still exiting; once closing, nothing starts. A session awaiting attach is busy,
// so the queue and wakes hold what’s for it, but begin doesn’t refuse it: Send now, a direct delivery and a scheduled
// wake reach deliver without the queue and start a turn there, as they did before Running, a gap #1135 leaves open.
//
// It also keeps each live process that can outlive its turn, its execution (designs/508/1975-live-process.md): a Claude
// Code CLI on this computer. The execution holds the process’s MCP token. It retires the moment Postbox decides to end
// the process (exit() below; designs/508/1975-live-process.md, “Retiring is decided, not waited for”), so its token is
// refused from then (mcp-caller.mjs), and it goes when the process exits, or when the Stop watchdog gives up on it.

import { randomUUID } from 'node:crypto';

/** @typedef {any} Turn  a live turn, as turn-run.mjs’s newTurn makes it; Running reads only its sessionId */
/** @typedef {{ turn: Turn, held: any[], silent: boolean }} Exiting  what waits for a stopped turn’s exit */
/**
 * @typedef {{ token: string, backend: string, refused?: boolean, retiring: boolean, outlived: boolean, held: any[], gone: Promise<void>, exit: () => void,
 *   control: { stop?: (keep: any[]) => unknown, stopJob?: (job: any) => unknown, admit?: (session: any, message: any, ctx: any) => any, free?: () => void,
 *     holding?: () => { subagents: number, looping: boolean, owed?: number },
 *     grant?: (session: any, ...ctxs: any[]) => { now: string[], next: string[][] } }, atLimit?: { jobs: any[], held: any }, asker?: any }} Execution
 *   a live process that can outlive its turn: its token; whether a turn has ended in it while it ran on (outlived); what
 *   waits for it to exit (held, as a turn’s pending); its exit (gone, settled by exit()); what reaches it with no turn;
 *   the jobs it ran when the limit ended it (atLimit), whose stop wakes the agent at the exit (live-wakes.mjs); and the
 *   last turn that ran in it (asker), which a subagent’s permission prompt between turns is for (prompt-asker.mjs)
 */

export class Running {
  constructor() {
    /** @type {Map<string, Turn>} sessionId → its live turn */
    this.turns = new Map();
    /** @type {Map<string, Exiting>} sessionId → its stopped turn whose process hasn’t exited yet */
    this.exiting = new Map();
    /** @type {Map<string, string>} sessionId → the host whose turn it waits to attach again */
    this.awaiting = new Map();
    /**
     * @type {Map<string, Turn>} sessionId → its turn that left last: the end of a turn settles its replies after it
     * leaves, so Delivery reads what the turn was (a summary, a retry, a host turn’s ending) when its replies are final.
     * One per session, replaced by the next, and never read to decide whether the session is busy.
     */
    this.left = new Map();
    /** @type {Map<string, (() => void)[]>} sessionId → what waits for its stopped turn to exit (afterExit) */
    this.exitWaits = new Map();
    /** @type {Map<string, Execution>} sessionId → its live process that can outlive its turn */
    this.executions = new Map();
    /** Whether a shutdown stopped waiting for stopped turns to exit (releaseWaits) */
    this.released = false;
    /** @type {() => void} settles `release` */
    this.unblock = () => {};
    /** Settles when a shutdown stops waiting, so a wait for a live process’s exit (processExit) ends too */
    this.release = new Promise((done) => {
      this.unblock = () => done(undefined);
    });
    this.shuttingDown = false;
  }

  /** The session’s live turn, if one runs. @param {string} sessionId */
  turnOf(sessionId) {
    return this.turns.get(sessionId);
  }

  /** The session’s stopped turn still exiting, with what waits for it, if there is one. @param {string} sessionId */
  exitOf(sessionId) {
    return this.exiting.get(sessionId);
  }

  /**
   * A turn running, or a stopped one still exiting: what moving an agent waits for (Placement). Narrower than busy():
   * an agent may move off a host whose turn waits to be attached, since that host may never answer (#1135).
   * @param {string} sessionId
   */
  midTurn(sessionId) {
    // A process that outlived its turn is mid-turn for placement too: it isn’t moved to or from a host (#1975).
    return this.turns.has(sessionId) || this.exiting.has(sessionId) || this.executions.has(sessionId);
  }

  /** Whether the session’s turn on a host waits to be attached again (#1135). @param {string} sessionId */
  awaitsAttach(sessionId) {
    return this.awaiting.has(sessionId);
  }

  /**
   * Whether a session can’t take a delivery now, so what’s queued for it waits: a turn running, a stopped one still
   * exiting, a host turn waiting to be attached again, or a live process being ended (retiring). An idle live process
   * isn’t busy: a message is offered to it, and enters it or waits for its exit (live-admit.mjs; designs/508/
   * 1975-live-process.md, 2b). The one rule a wake and a drain read.
   * @param {string} sessionId
   */
  busy(sessionId) {
    const execution = this.executions.get(sessionId);
    return this.turns.has(sessionId) || this.exiting.has(sessionId) || this.awaiting.has(sessionId) || Boolean(execution?.retiring);
  }

  /** Every live turn, as a list of its own, so ending one while going through them skips none. */
  all() {
    return [...this.turns.values()];
  }

  /** Postbox is shutting down: no new turn starts, since its process would outlive Postbox. */
  get closing() {
    return this.shuttingDown;
  }

  /** A turn starts. @param {Turn} turn */
  begin(turn) {
    const id = turn.sessionId;
    if (this.shuttingDown) throw new Error(`Postbox is closing, so session ${id}’s turn can’t start.`);
    if (this.turns.has(id)) throw new Error(`Session ${id} already has a turn running.`);
    if (this.exiting.has(id)) throw new Error(`Session ${id}’s stopped turn is still exiting.`);
    this.turns.set(id, turn);
  }

  /**
   * The session’s live turn was stopped, and waits for its process to exit. It stays live until end(), so what its
   * abort runs still finds it.
   * @param {string} sessionId @param {Exiting} entry
   */
  exit(sessionId, entry) {
    if (this.turns.get(sessionId) !== entry.turn) throw new Error(`The turn exiting for session ${sessionId} isn’t its live turn.`);
    this.exiting.set(sessionId, entry);
    this.retire(sessionId); // its process is being ended: its token is refused from now, not from its exit (#126)
  }

  /**
   * A process that can outlive its turn starts for the session, with a token of its own. One per session. `backend` is
   * the adapter that runs it: a message enters it only while the agent is still on that backend (live-admit.mjs).
   * @param {string} sessionId @param {string} [backend] @returns {Execution}
   */
  openExecution(sessionId, backend = '') {
    if (this.executions.has(sessionId)) throw new Error(`Session ${sessionId} already has a live process.`);
    let exit = () => {};
    const gone = new Promise((done) => {
      exit = () => done(undefined);
    });
    /** @type {Execution} */
    const execution = { token: randomUUID(), backend, retiring: false, outlived: false, held: [], gone, exit, control: {} };
    this.executions.set(sessionId, execution);
    return execution;
  }

  /** The session’s live process that can outlive its turn, if there is one. @param {string} sessionId */
  executionOf(sessionId) {
    return this.executions.get(sessionId);
  }

  /** Postbox has decided to end the session’s live process: its token is refused from now. @param {string} sessionId */
  retire(sessionId) {
    const execution = this.executions.get(sessionId);
    if (execution) execution.retiring = true;
  }

  /**
   * The session’s live process has exited, or Postbox waits for it no longer: its record goes, if it’s still this one, and
   * whoever waits for its exit (processExit) goes on. One that ended with its first turn told no one, so a temporary agent
   * ended in that turn never left its room (#2407).
   * @param {string} sessionId @param {Execution | undefined} execution  as openExecution gave it
   */
  closeExecution(sessionId, execution) {
    if (!execution) return;
    if (this.executions.get(sessionId) === execution) this.executions.delete(sessionId);
    execution.exit();
  }

  /** The session’s live turn leaves. @param {string} sessionId */
  end(sessionId) {
    const turn = this.turns.get(sessionId);
    this.turns.delete(sessionId);
    if (turn) this.left.set(sessionId, turn);
  }

  /**
   * The turn an item came from, while it runs or after it left: a live turn, or the session’s last to leave, whose end
   * may still be settling its replies. Undefined for any other, such as a turn from before a restart.
   * @param {string} sessionId @param {string} turnId
   */
  turnFor(sessionId, turnId) {
    for (const turn of [this.turns.get(sessionId), this.left.get(sessionId)]) if (turn?.id === turnId) return turn;
    return undefined;
  }

  /** The session’s stopped turn has exited. @param {string} sessionId */
  exited(sessionId) {
    this.exiting.delete(sessionId);
    for (const done of this.exitWaits.get(sessionId) ?? []) done();
    this.exitWaits.delete(sessionId);
  }

  /**
   * Settles once the session’s stopped turn has exited, or at once if none is exiting: what forgetting a deleted
   * persona waits for, since its CLI may write the memory being removed as it exits (#1797). The stop’s watchdog
   * (turn-stop.mjs) ends the wait for a process that never exits, and so does a shutdown (releaseWaits).
   * @param {string} sessionId @returns {Promise<void>}
   */
  afterExit(sessionId) {
    // Once a shutdown stopped waiting (releaseWaits), no wait would ever settle: none is made.
    if (!this.exiting.has(sessionId) || this.released) return Promise.resolve();
    const waits = this.exitWaits.get(sessionId) ?? [];
    this.exitWaits.set(sessionId, waits);
    return new Promise((done) => waits.push(() => done()));
  }

  /**
   * Its live process’s exit, if one outlives its turn: what the agent’s removal waits for too, beside afterExit (#1975).
   * Settled at once after a shutdown stopped waiting, as afterExit is. @param {string} sessionId
   */
  processExit(sessionId) {
    const execution = this.executions.get(sessionId);
    if (!execution || this.released) return Promise.resolve();
    return Promise.race([execution.gone, this.release]);
  }

  /** Settles once no deleted session has a stopped turn exiting or a live process (#2230). @param {(sessionId: string) => boolean} exists */
  exitsOfDeleted(exists) {
    const gone = [...new Set([...this.exiting.keys(), ...this.executions.keys()])].filter((id) => !exists(id));
    return Promise.all(gone.flatMap((id) => [this.afterExit(id), this.processExit(id)]));
  }

  /** Settles every wait for a stopped turn’s exit: Postbox, shutting down, waits for those processes no longer. */
  releaseWaits() {
    this.released = true;
    this.unblock();
    for (const waits of this.exitWaits.values()) for (const done of waits) done();
    this.exitWaits.clear();
  }

  /** The session’s turn on a host waits to be attached again (#1135). @param {string} sessionId @param {string} hostId */
  awaitAttach(sessionId, hostId) {
    this.awaiting.set(sessionId, hostId);
  }

  /** The session’s turn on a host no longer waits: attached, given up, or its agent moved off that host. @param {string} sessionId */
  attached(sessionId) {
    this.awaiting.delete(sessionId);
  }

  /** Postbox is shutting down (#126). */
  close() {
    this.shuttingDown = true;
  }
}
