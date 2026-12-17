// A temporary agent has left: its harness’s record of its session goes too (#2426). Postbox keeps its own, the thread its
// work was in. Nothing waits for this, and what can’t be deleted stays, with a line in the log.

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

/** @param {any} rt @param {any} persona @param {{ harness: string, session: string }[]} records @returns {Promise<void>} */
export async function dropRecords(rt, persona, records) {
  const hostId = hostOf(persona);
  for (const r of records) {
    try {
      if (hostId) await askPlace(rt.remote.hosts, hostId, { do: 'forget', ...r });
      else await dropRecord({ ...r, home: rt.home, env: envOf(rt), codex: findCodex() });
    } catch (e) {
      console.error(`Postbox couldn’t delete what ${r.harness} keeps of @${persona.handle}’s session, so it stays: ${/** @type {Error} */ (e).message}`);
    }
  }
}
