// Look up recorded commits through the authorized host link, grouping them by command folder (#718).

import { OBJECT_ID, OBSERVED_COMMITS } from '../../shared/remote-protocol-observation.mjs';
import { checkHostPath } from '../../shared/remote-settings.mjs';
import { askPlace } from './hosts-places.mjs';

const WAIT_MS = 3000;
/** A host that didn’t answer isn’t asked again for this long, so each Work read doesn’t wait on it. */
const QUIET_MS = 60_000;

/** @typedef {{ id: string, host: { id: string }, cwd?: string, sha: string }} HostCommit */
/** @typedef {import('./host/git-observation.mjs').CommitState} CommitState */

/** @param {HostCommit[]} entries @returns {Promise<Record<string, CommitState>>} */
export async function unknownCommits(entries) {
  return Object.fromEntries(entries.map((c) => [c.id, { pushed: null }]));
}

/** @param {import('./hosts.mjs').HostManager|null|undefined} hosts */
export function commitObserver(hosts) {
  if (!hosts) return unknownCommits;
  /** @type {Map<string, number>} */ const silent = new Map();
  /** @param {HostCommit[]} entries */
  return async (entries) => {
    const states = await unknownCommits(entries);
    const groups = new Map();
    for (const entry of entries) {
      if (!checkHostPath(entry.cwd, 'Commit folder').ok || !OBJECT_ID.test(entry.sha)) continue;
      if (Date.now() - (silent.get(entry.host.id) ?? -QUIET_MS) < QUIET_MS) continue;
      const key = JSON.stringify([entry.host.id, entry.cwd]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    const until = Date.now() + WAIT_MS;
    const signal = AbortSignal.timeout(WAIT_MS);
    for (const group of groups.values()) {
      if (signal.aborted) break;
      if (Date.now() - (silent.get(group[0].host.id) ?? -QUIET_MS) < QUIET_MS) continue; // it failed for a folder before this one
      if (!(await observeGroup(hosts, group, states, { until, signal }))) silent.set(group[0].host.id, Date.now());
    }
    return states;
  };
}

/**
 * False when the host failed or timed out, so it’s left alone for a while.
 * @param {import('./hosts.mjs').HostManager} hosts @param {HostCommit[]} group
 * @param {Record<string, CommitState>} states @param {{ until: number, signal: AbortSignal }} deadline
 */
async function observeGroup(hosts, group, states, { until, signal }) {
  const { host, cwd } = group[0];
  for (let i = 0; i < group.length; i += OBSERVED_COMMITS) {
    const batch = group.slice(i, i + OBSERVED_COMMITS);
    const waitMs = until - Date.now();
    if (waitMs <= 0 || signal.aborted) return true; // out of time, not a host that failed
    try {
      const reply = await askPlace(
        hosts,
        host.id,
        { do: 'observe', folder: cwd, commits: batch.map((c) => c.sha) },
        {
          waitMs,
          againMs: waitMs,
          signal,
        },
      );
      const observation = reply.observation;
      if (!observation || observation.commits.length !== batch.length) return true; // it answered: this folder just has no readable state
      for (const [j, c] of batch.entries()) states[c.id] = { ...observation.commits[j], worktree: observation.worktree };
    } catch {
      // The host may be unavailable or running an older daemon. The remaining states are unknown.
      return false;
    }
  }
  return true;
}
