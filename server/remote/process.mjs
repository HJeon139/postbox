// A turn on a remote host, in spawn’s shape (#120): remoteSpawn returns a spawn function whose child is backed by the
// host’s daemon over a link, so the stream mappers and the adapters don’t change. How it differs from a local child,
// and what it needs of the link: designs/architecture/remote-hosts.md, “The link and the remote process on the laptop”.
// A line’s offset is its identity: one below `next` is a repeat and is dropped, so a line is applied once however
// often it’s read.

import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { MESSAGE_FILE } from '../../shared/remote-protocol.mjs';
import { finish } from './process-end.mjs';
import { apply, applyIn, handle, onDaemonError, onStarted, settle } from './process-receive.mjs';
import { ack, build, keepJobs, pump, read, resume, send, sendStart, startFiles, startOf } from './process-send.mjs';
import { makeStdin } from './process-stdin.mjs';
import { inPostboxWords } from './start-failure.mjs';

export { ACK_LINES, ACK_MS } from './process-receive.mjs';

/** What a link that gave up under a turn didn’t do, and what to do then, and where: its card has the button that reconnects it. */
const LINK_LOST = Object.freeze({ so: 'the connection to it ended', andThen: 'reconnect it', where: 'from its card in Settings › Hosts' });

/**
 * @typedef {{ send: (msg: object) => boolean, destination?: string } & import('node:events').EventEmitter} RemoteConnection
 * @typedef {'file' | 'none' | 'held'} StdinKind
 * @typedef {{ name: string, text: string }} TurnFile
 * @typedef {{ name: string, text: string }} AgentFile
 * @typedef {{ name: string, files: { path: string, text: string }[], hook: boolean }} AgentPlugin
 * @typedef {{ name: string, base64: string }} Attachment
 */

/**
 * A spawn function for one remote turn, to pass as an adapter’s spawnImpl. Each call starts a turn on the host: `turn`
 * names the first, and a later call gets a fresh ID, read from the child’s `turn`. With `attach`, each call reads an
 * existing turn instead and sends no `start`. agentFile, agentPlugin and attachments go in every `start` as they are
 * (designs/architecture/remote-hosts.md, “Postbox and the daemon”).
 * @param {{ connection: RemoteConnection, harness: import('../../shared/remote-protocol.mjs').Harness, folder: string,
 *           stdin: StdinKind, env?: Record<string, string>, files?: TurnFile[], agentFile?: AgentFile, agentPlugin?: AgentPlugin, turn?: string,
 *           attach?: { from?: number }, attachments?: Attachment[], claudeCheck?: { denyPrompts: boolean }, resent?: boolean }} o
 *   resent: the first start goes again after a restart (#2088), so the host’s turn-exists means it has the turn
 * @returns {(bin: string, args?: readonly string[], opts?: object) => RemoteProcess}
 */
export function remoteSpawn({ connection, stdin, turn, attach, resent, ...given }) {
  let first = turn;
  return (_bin, args = [], _opts) => {
    const id = first ?? randomUUID();
    // Only the first: a later host turn of the same turn (nextTurn) has a new ID.
    const again = resent === true && first !== undefined;
    first = undefined;
    if (attach) return attachRemote(connection, { turn: id, from: attach.from ?? 0, stdin });
    const p = new RemoteProcess(connection, { turn: id, start: startOf({ stdin, ...given }, args) });
    // A start sent again after a restart (#2088): the host’s turn-exists then means it has the turn.
    if (again) p.startResent = true;
    return p;
  };
}

/**
 * A turn that’s already on the host, read from `from` (0 by default, for a fresh mapper after a Postbox restart). No
 * `start` is sent. A held stdin still forwards lines.
 * @param {RemoteConnection} connection @param {{ turn: string, from?: number, stdin?: StdinKind }} o
 */
export function attachRemote(connection, { turn, from = 0, stdin = 'none' }) {
  return new RemoteProcess(connection, { turn, from, stdin });
}

/** The child remoteSpawn and attachRemote return. */
export class RemoteProcess extends EventEmitter {
  /**
   * @param {RemoteConnection} connection
   * @param {{ turn: string, start?: { harness: string, folder: string, argv: string[], env: Record<string, string>, stdin: StdinKind,
   *           files: TurnFile[], agentFile?: AgentFile, attachments?: Attachment[] }, from?: number, stdin?: StdinKind }} o  start for a new turn, or
   *   from to attach to one
   */
  constructor(connection, { turn, start, from = 0, stdin }) {
    super();
    /** Marks this child as remote, for process-group.mjs. It has no `pid`. */
    this.remote = true;
    this.turn = turn;
    /** @type {number | null} */
    this.exitCode = null;
    /** @type {string | null} */
    this.signalCode = null;
    this.killed = false;
    /** The daemon found no live runner and no exit.json: the turn ended without saying how. */
    this.interrupted = false;
    /** `exit` has been emitted. */
    this.ended = false;
    this.stdout = new Readable({ read() {} });
    this.stderr = new Readable({ read() {} });
    this.conn = connection;
    this.kind = start?.stdin ?? stdin ?? 'none';
    this.startBody = start ? { turn, ...start } : null;
    checkStart(this);
    /** `start` was handed to the connection (or isn’t needed). */
    this.startSent = !start;
    /** `start` was written to a channel that had its welcome, so it may be on the host (or isn’t needed). */
    this.startWritten = !start;
    this.startResent = false;
    this.started = !start;
    this.next = from;
    this.acked = from;
    this.unacked = 0;
    /** @type {NodeJS.Timeout | null} */
    this.ackTimer = null;
    this.stopSent = false;
    this.stopPending = false;
    /** @type {{ keep: { id: string, command: string }[], at: number } | null} what keepJobs asked, until the host has answered */
    this.keep = null;
    /** @type {string[]} */
    this.queue = [];
    /** @type {{ line: string, sent: boolean, base: number } | null} */
    this.inFlight = null;
    /** For a held stdin: in.jsonl’s size at the last `written`, and the offset past the last in.jsonl line emitted. */
    this.inUpTo = 0;
    this.inNext = 0;
    /**
     * A line lost in a drop, being looked for in in.jsonl (designs/architecture/remote-hosts.md, “A held line lost in a
     * drop”), from where it would start.
     */
    /** @type {{ line: string, base: number } | null} */
    this.checking = null;
    this.stdin = this.makeStdin();
    this.onMessage = (m) => this.handle(m);
    this.onConnected = () => this.resume();
    // A link that gives up: its failure in Postbox’s words, since the turn’s reply keeps it and its agent reads it (#732).
    this.onError = (e) => this.fail(e instanceof Error ? inPostboxWords(e, connection.destination ?? 'the host', LINK_LOST) : new Error(String(e)));
    begin(this, connection, start);
  }

  /**
   * Sends the daemon’s `stop`, once, and never a `start` from here on. False if the turn has already ended. A start
   * that may have reached the host but isn’t confirmed is stopped again at each welcome and at its `started` (the
   * design, “The link and the remote process on the laptop”). @param {string} [_signal]  any: the daemon decides
   */
  kill(_signal) {
    if (this.ended) return false;
    this.killed = true;
    if (!this.startWritten) {
      // Nothing is on the host yet (a file stdin not ended, spawn just returned, or no channel had its welcome when
      // start went): there’s nothing to stop there.
      this.startBody = null;
      this.finish({ code: null, signal: 'SIGINT' });
      return true;
    }
    if (this.stopSent) return true;
    this.stopSent = true;
    this.stopPending = !this.send('stop', { turn: this.turn });
    return true;
  }

  /** Sends the daemon’s stop again, for a killed turn the host hasn’t said has ended (#2081). False if there’s none. */
  stopAgain() {
    if (this.ended || !this.killed || !this.startWritten) return false;
    this.stopPending = !this.send('stop', { turn: this.turn });
    return true;
  }

  keepJobs(keep, at) {
    return keepJobs(this, keep, at);
  }

  // ── Sending ─────────────────────────────────────────────────────────────────────────

  build(type, body) {
    return build(this, type, body);
  }

  send(type, body) {
    return send(this, type, body);
  }

  startFiles(text) {
    return startFiles(this, text);
  }

  sendStart(body) {
    return sendStart(this, body);
  }

  read() {
    return read(this);
  }

  ack() {
    return ack(this);
  }

  pump() {
    return pump(this);
  }

  resume() {
    return resume(this);
  }

  // ── Receiving ───────────────────────────────────────────────────────────────────────

  handle(m) {
    return handle(this, m);
  }

  onStarted() {
    return onStarted(this);
  }

  apply(m) {
    return apply(this, m);
  }

  applyIn(m) {
    return applyIn(this, m);
  }

  settle(arrived) {
    return settle(this, arrived);
  }

  onDaemonError(m) {
    return onDaemonError(this, m);
  }

  // ── Ending ──────────────────────────────────────────────────────────────────────────

  /** @param {string} text */
  note(text) {
    if (!this.ended) this.stderr.push(`Postbox: ${text}\n`);
  }

  /** @param {Error & { code?: string }} e */
  fail(e) {
    if (this.ended) return;
    this.emit('error', e);
    this.finish({ code: null, signal: null }, { lost: true });
  }

  finish(exit, o) {
    return finish(this, exit, o);
  }

  makeStdin() {
    return makeStdin(this);
  }
}

/**
 * Checks a new turn’s start now, as spawn checks its arguments, so a bad argv or env throws where the adapter calls
 * spawn. The message file isn’t written yet; its size is checked again when it is.
 * @param {RemoteProcess} p
 */
function checkStart(p) {
  if (p.startBody?.stdin === 'file' && p.startBody.files.some((f) => f.name === MESSAGE_FILE))
    throw new TypeError(`A turn with a file stdin gets ${MESSAGE_FILE} from what’s written to stdin, so files can’t carry one.`);
  if (p.startBody) p.build('start', p.startFiles(''));
}

/** Listens to the connection, then starts or reads the turn. @param {RemoteProcess} p @param {RemoteConnection} connection @param {object} [start] */
function begin(p, connection, start) {
  connection.on('message', p.onMessage);
  connection.on('connected', p.onConnected);
  connection.on('error', p.onError);
  // After spawn returns, as a local child’s events come, so the adapter has its listeners on first.
  process.nextTick(() => {
    if (p.ended) return;
    if (!start) p.read();
    else if (p.kind !== 'file') p.sendStart(p.startFiles(null));
  });
}
