// The daemon’s broker (#120): what the daemon does for each turn’s shim, and for Codex’s approval requests, between the
// agent on the host and Postbox. What it writes down and checks: designs/architecture/remote-protocol.md,
// “The daemon’s broker”. daemon.mjs hands it each shim connection and Postbox’s messages for it.

// The broker is a state object (broker-state.mjs) and the modules that take it first: a shim’s connection
// (broker-shim.mjs), its calls (broker-tools.mjs) and prompts (broker-prompts.mjs), Postbox’s messages
// (broker-postbox.mjs), the snapshot (broker-snapshot.mjs) and its reading tools (broker-reading.mjs), the agent’s
// files (broker-files.mjs), the turn folder’s records (broker-records.mjs) and their replay (broker-replay.mjs), and
// Codex’s approvals (broker-codex.mjs).

import { RELAY_PREFIX } from '../../../shared/remote-protocol.mjs';
import { checkWrite, watchCodex } from './broker-codex.mjs';
import { inFlight } from './broker-offline.mjs';
import { endFeaturesWait, featuresKnown } from './broker-pictures.mjs';
import { driverLost, onHello, onMessage } from './broker-postbox.mjs';
import { stopTurn } from './broker-prompts.mjs';
import { note } from './broker-records.mjs';
import { load } from './broker-replay.mjs';
import { shimConnection } from './broker-shim.mjs';
import { saveSnapshot } from './broker-snapshot.mjs';
import { brokerState } from './broker-state.mjs';

export { CODEX_DECLINE, codexDeclineLine, codexPromptId } from './broker-codex.mjs';
export { inlineAppFiles } from './broker-files.mjs';
export { readConversation, readMessage } from './broker-reading.mjs';
export { STOPPED_TEXT } from './broker-state.mjs';

/** The broker's close (createBroker's `close`). @param {import('./broker-state.mjs').Broker} b */
function closeBroker(b) {
  b.closed = true;
  const writing = inFlight(b);
  for (const t of b.tools.values()) {
    if (t.timer) {
      b.timers.clearTimeout(t.timer);
      t.timer = undefined;
    }
  }
  for (const w of b.watches.values()) if (w.timer) b.timers.clearTimeout(w.timer);
  b.watches.clear();
  for (const t of b.orphanTimers) b.timers.clearTimeout(t);
  b.orphanTimers.clear();
  endFeaturesWait(b);
  return Promise.allSettled(writing).then(() => {});
}

/**
 * The broker for one daemon. Everything it needs from the daemon is passed in, so tests drive it without one.
 * @param {import('./broker-state.mjs').BrokerOptions} o
 */
export function createBroker(o) {
  const b = brokerState(o);
  return {
    /** A shim’s connection to the daemon’s socket. Its first line is its hello. @param {{ first: string, write: (s: string) => boolean, end: () => void }} io */
    shim: (io) => shimConnection(b, io),
    /** @param {any} m @param {{ send: (type: string, body: Record<string, unknown>) => void, fail: (code: string, text: string) => void }} reply */
    message: (m, reply) => onMessage(b, m, reply),
    /** @param {(type: string, body: Record<string, unknown>) => void} send */
    hello: (send) => onHello(b, send),
    /** The driving Postbox’s `features` are known, said or not (daemon-conn.mjs): the calls held for them go (sendTool). */
    features: () => featuresKnown(b),
    /** The driving Postbox went away (not replaced by the same one): its unsettled reads (and on a takeover, asked calls) settle now. @param {string} [reason] */
    driverLost: (reason) => driverLost(b, reason),
    /** Replays every turn folder’s records, and starts watching the held Codex turns still running. @param {{ turn: string, state: string }[]} turns */
    load: (turns) => load(b, turns),
    /** Before a turn’s runner starts: its driving Postbox’s instance (#612) and its pending snapshot go into the new folder. @param {string} turn @param {string | null} [instance] */
    async starting(turn, instance) {
      if (typeof instance === 'string' && !instance.startsWith(RELAY_PREFIX)) {
        b.drivers.set(turn, instance);
        await note(b, turn, 'tools', { op: 'driver', id: '-', instance });
      }
      const snap = b.pendingSnapshots.get(turn);
      if (snap) await saveSnapshot(b, turn, snap);
    },
    /** Once a turn’s runner is up. @param {string} turn */
    started: (turn) => watchCodex(b, turn),
    /** Stop arrived for a turn: its shims are refused from now on, and its prompts can’t be answered. @param {string} turn */
    stopping: (turn) => stopTurn(b, turn),
    /** @param {string} turn @param {string} line */
    checkWrite: (turn, line) => checkWrite(b, turn, line),
    /** Whether a turn is stopping. @param {string} turn */
    isStopping: (turn) => b.stopping.has(turn),
    /**
     * Stops the broker's timers and watches. Resolves, and never rejects, once the writes started before it have settled:
     * the journal appends and snapshot writes (broker-records.mjs chain), and the answers being written (a claim is held
     * until its record is). From the close on, the broker starts no write: a call or prompt that needs one is refused.
     * So a caller that removes the turn folders waits for this first. The daemon's own writes are closeDaemon's.
     * @returns {Promise<void>}
     */
    close: () => closeBroker(b),
    /** For tests: what waits. */
    get pending() {
      return {
        tools: [...b.tools.values()].filter((t) => !t.replied),
        prompts: [...b.prompts.values()],
        expiries: [...b.expiries.values()],
        watches: [...b.watches.keys()],
      };
    },
  };
}
