// The name a host reached by an IP address gives itself (#2716; designs/architecture/remote-hosts.md, “A host in the
// agents list is a badge”): its `hostname`, said in each welcome, kept on the host as `machine` so agents and its badge
// go by it while it’s away and after a restart too. A name another computer goes by, or would without its short name,
// isn’t taken. A short name or destination the person gives later can still match one; then `computer` refuses it and
// says to give one a short name (child-computer.mjs).

import { badgeOf, machineName, REMOVED_BADGE, reachedByAddress } from '../../shared/host-badge.mjs';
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
 * before #2716, leaves what’s kept; one that’s no name (machineName), or that another computer goes by or would, clears it.
 * @param {import('./host-service.mjs').Hosts} hosts @param {string} id @param {() => string} [here]  Postbox’s computer’s name, for a test
 */
export function keepMachine(hosts, id, here) {
  const h = hosts.store.state.hosts?.[id];
  const st = hosts.manager?.status(id);
  const said = st?.welcome?.machine;
  if (!h || typeof said !== 'string' || !reachedByAddress(h)) return;
  // A renamed host’s old link, still needed, speaks for the old destination, not this one.
  if (st.name !== h.name) return;
  // A removed host’s record is gone (putHost), so it holds no name.
  const others = Object.values(hosts.store.state.hosts ?? {}).filter((/** @type {any} */ o) => o.id !== id);
  // Every name another host has or would go by: its badge, the name it keeps under a short name, and its “host-” name.
  const theirs = others.flatMap((/** @type {any} */ o) => [badgeOf(o), o.machine ?? '', badgeOf({ id: o.id, name: o.name })]);
  const taken = new Set([ownName(here), REMOVED_BADGE, ...theirs].map((n) => n.toLowerCase()));
  // Its start, or when another goes by that, its end (gpu-node-02 is node-02).
  const next = [machineName(said), machineName(said, true)].find((n) => n && !taken.has(n)) ?? undefined;
  if (next === h.machine) return;
  const { machine: _was, ...rest } = h;
  hosts.store.emit('host', next ? { ...rest, machine: next } : rest);
}
