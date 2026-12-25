// The name a host reached by an IP address gives itself (#2716; designs/architecture/remote-hosts.md, “A host in the
// agents list is a badge”): its `hostname`, said in each welcome, kept on the host as `machine` so agents and its badge
// go by it while it’s away and after a restart too. A name another computer goes by isn’t taken, so no two share one.

import { badgeOf, machineName, reachedByAddress } from '../../shared/host-badge.mjs';
import { ownName } from '../child-computer.mjs';

/** Keeps each host’s own name from its welcomes. @param {import('./host-service.mjs').Hosts} hosts */
export function watchMachines(hosts) {
  hosts.manager?.on('status', (/** @type {string} */ id) => {
    try {
      keepMachine(hosts, id);
    } catch (e) {
      console.error(`Postbox couldn’t keep a host’s name: ${e?.message ?? e}`);
    }
  });
}

/**
 * Keeps the name a host’s welcome says, when it’s reached by an IP address. A welcome that says none, from a daemon
 * before #2716, leaves what’s kept; one that’s no name (machineName), or that another computer goes by, clears it.
 * @param {import('./host-service.mjs').Hosts} hosts @param {string} id @param {() => string} [here]  Postbox’s computer’s name, for a test
 */
export function keepMachine(hosts, id, here) {
  const h = hosts.store.state.hosts?.[id];
  const said = hosts.manager?.status(id)?.welcome?.machine;
  if (!h || h.removed || typeof said !== 'string' || !reachedByAddress(h)) return;
  const others = Object.values(hosts.store.state.hosts ?? {}).filter((/** @type {any} */ o) => o.id !== id && !o.removed);
  const taken = new Set([ownName(here), ...others.map(badgeOf)].map((n) => n.toLowerCase()));
  const name = machineName(said);
  const next = name && !taken.has(name) ? name : undefined;
  if (next === h.machine) return;
  const { machine: _was, ...rest } = h;
  hosts.store.emit('host', next ? { ...rest, machine: next } : rest);
}
