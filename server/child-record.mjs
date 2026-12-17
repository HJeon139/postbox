// A temporary agent has left: its harness’s record of its session goes too (#2426). Postbox keeps its own, the thread its
// work was in, and any file the agent wrote there itself, which its parent is told of. So it comes before the result. What
// can’t be deleted stays, with a line in the log, and keeps no one in the room.

import { homedir } from 'node:os';
import { agentEnv } from '../shared/agent-env.mjs';
import { findCodex } from './adapters/codex-models.mjs';
import { dropRecord } from './remote/host/session-record.mjs';
import { askPlace } from './remote/hosts-places.mjs';
import { hostOf } from './remote/placement.mjs';

/** Where each harness’s session id is in an agent’s saved state. @type {Record<string, string>} */
const ID_OF = { 'claude-code': 'claudeSessionId', codex: 'codexThreadId', 'antigravity-cli': 'agySessionId' };

/**
 * The records a temporary agent leaves: one for each harness it ran on, as the person may have changed it. None for an
 * agent they keep, nor one whose id another agent has too.
 * @param {any} rt @param {any} se @param {any} persona @returns {{ harness: string, session: string }[]}
 */
export function recordsOf(rt, se, persona) {
  if (!persona?.child) return [];
  const others = Object.values(rt.store.state.sessions).filter((/** @type {any} */ o) => o.id !== se.id);
  return Object.entries(ID_OF).flatMap(([harness, key]) => {
    const session = se.backendState?.[key];
    const shared = others.some((/** @type {any} */ o) => o.backendState?.[key] === session);
    return typeof session === 'string' && session && !shared ? [{ harness, session }] : [];
  });
}

/** The environment the harness ran with; under another home folder than yours, as in tests, nothing of yours is in it. @param {any} rt */
function envOf(rt) {
  const { CLAUDE_CONFIG_DIR: _dir, CODEX_HOME: _codex, ...rest } = agentEnv(process.env);
  if (rt.home !== homedir()) return { ...rest, HOME: rt.home };
  return agentEnv(process.env);
}

/** How long a host gets to do it. It just ran the agent’s turn, and the agent’s parent waits for its result. */
const HOST_MS = 15_000;

/**
 * Deletes them, and gives what the agent’s parent is told: where the files of its own that stay are, or nothing.
 * @param {any} rt @param {any} persona @param {{ harness: string, session: string }[]} records @returns {Promise<string>}
 */
export async function dropRecords(rt, persona, records) {
  const hostId = hostOf(persona);
  /** @type {string[]} */
  const own = [];
  for (const r of records) {
    try {
      const kept = hostId
        ? (await askPlace(rt.remote.hosts, hostId, { do: 'forget', ...r }, { waitMs: HOST_MS })).kept
        : await dropRecord({ ...r, home: rt.home, env: envOf(rt), codex: findCodex() });
      if (kept) own.push(kept);
    } catch (e) {
      console.error(`Postbox couldn’t delete what ${r.harness} keeps of @${persona.handle}’s session, so it stays: ${/** @type {Error} */ (e).message}`);
    }
  }
  return own
    .map((dir) => `\n\nIt left files of its own in its harness’s folder for that session, which Postbox keeps: ${dir}. Copy what you want from there.`)
    .join('');
}
