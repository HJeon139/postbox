// #2146: a room whose Claude Code process has ended its first turn and runs on, held between turns by a background
// subagent, for the tests of what it writes between turns and when their steps stall.

import { handleMcp } from '../server/mcp.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, until } from './live-process-room.mjs';

export const call = (
  /** @type {any} */ rt,
  /** @type {string} */ sessionId,
  /** @type {string} */ name,
  /** @type {any} */ args,
  /** @type {string} */ token,
) => handleMcp(rt, sessionId, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token);

export const SUBAGENT = fixture('background-subagent');
/**
 * Hand-cut from background-subagent (2.1.296): its first lines, to the Agent call’s result (line 23), with the
 * background subagent listed (line 20), then a result of our own making, so the first turn ends with only the subagent
 * holding the process open; then the subagent’s own Bash call (line 34), after which the test holds the CLI and makes
 * the subagent’s call to Postbox. Then the subagent’s end (lines 44 to 46), and the turn the CLI starts for it, to its
 * result (lines 47 to 58).
 */
export const STREAM = [
  ...SUBAGENT.slice(0, 23),
  { type: 'result', subtype: 'success', is_error: false, result: 'Started.' },
  SUBAGENT[33],
  ...SUBAGENT.slice(43, 58),
];
export const HELD = 25;

/** A progress block, as a background subagent shows it. @param {string} id */
export const progress = (id) => ({
  id,
  type: 'progress',
  version: 1,
  title: 'Sweep',
  fallback: 'Sweep',
  steps: [{ id: 's1', label: 'Sweep', state: 'running' }],
});

/**
 * A room whose first turn ended at its result, in a topic thread if asked, with its process held between turns by the
 * background subagent, playing `stream` (STREAM unless given), held after its line HELD. store: one with a data folder,
 * for what keeps files there, such as assets.
 * @param {{ topic?: boolean, stream?: any[], store?: any }} [o]
 */
export async function between({ topic = false, stream = STREAM, store = undefined } = {}) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([stream, 'block'], { pauseAfter: HELD, resume }, store ? { store } : undefined);
  let where = r.t.id;
  if (topic) {
    const root = r.rt.threads.addItem(r.t.id, { kind: 'user', text: 'Look into the sweep.' });
    where = r.rt.startTopic(r.t.id, root.id).threadId;
  }
  r.rt.sendMessage(where, { text: '@coder start the sweep in the background' });
  await until(
    () => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused && !r.rt.turns.has(r.se.id),
    'the first turn ended with its process running on',
  );
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  const lastTurn = /** @type {string} */ (r.store.state.sessions[r.se.id].lastTurnId);
  return { ...r, go, where, token: /** @type {string} */ (execution.token), lastTurn };
}

/** The work ledger’s publish entries, as they’re added. @param {any} rt */
export function publishes(rt) {
  const seen = /** @type {any[]} */ ([]);
  const add = rt.ledger.add.bind(rt.ledger);
  rt.ledger.add = (/** @type {string} */ convId, /** @type {any} */ entry) => {
    if (entry.kind === 'publish') seen.push(entry);
    return add(convId, entry);
  };
  return seen;
}
