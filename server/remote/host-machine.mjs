// The name a host reached by an IP address gives itself (#2716; designs/architecture/remote-hosts.md, “A host in the
// agents list is a badge”): its `hostname`, said in each welcome, kept on the host as `machine` so agents and its badge
// go by it while it’s away and after a restart too. A name another computer goes by, or would without its short name,
// isn’t taken, nor is it a short name (host-admin.mjs). A destination the person gives later can still match one; then
// `computer` refuses it and says to give one a short name (child-computer.mjs).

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
 * What a host keeps of the name it said: `machine` when it may go by it, or `refused` when another went by it then. A
 * name once refused stays refused until the host says another, so it takes none over because the host that had it
 * was removed, readdressed or once said no name. @param {any} h @param {string | null} name @param {Set<string>} taken
 * @returns {{ machine?: string, refused?: string }}
 */
function whatsKept(h, name, taken) {
  if (!name) return {};
  if (name === h.refused || taken.has(name)) return { refused: name };
  return { machine: name };
}

/**
 * Every name a computer other than host `id` goes by or would, lowercased: this one’s, `removed`, and for each other
 * host its badge, the name it keeps under a short name, and its “host-” name.
 * @param {import('./host-service.mjs').Hosts} hosts @param {string} id @param {() => string} [here]
 */
export function takenBesides(hosts, id, here) {
  // A removed host’s record is gone (putHost), so it holds no name.
  const others = Object.values(hosts.store.state.hosts ?? {}).filter((/** @type {any} */ o) => o.id !== id);
  const theirs = others.flatMap((/** @type {any} */ o) => [badgeOf(o), o.machine ?? '', badgeOf({ id: o.id, name: o.name })]);
  return new Set([ownName(here), REMOVED_BADGE, ...theirs].map((n) => n.toLowerCase()));
}

/**
 * Keeps the name a host’s welcome says, when it’s reached by an IP address (whatsKept). A welcome that says none, from
 * a daemon before #2716, leaves what’s kept.
 * @param {import('./host-service.mjs').Hosts} hosts @param {string} id @param {() => string} [here]  Postbox’s computer’s name, for a test
 */
export function keepMachine(hosts, id, here) {
  const h = hosts.store.state.hosts?.[id];
  const st = hosts.manager?.status(id);
  const said = st?.welcome?.machine;
  if (!h || typeof said !== 'string' || !reachedByAddress(h)) return;
  // A renamed host’s old link, still needed, speaks for the old destination, not this one.
  if (st.name !== h.name) return;
  const name = machineName(said);
  const kept = whatsKept(h, name, takenBesides(hosts, id, here));
  if (kept.machine === h.machine && kept.refused === h.refused) return;
  const { machine: _was, refused: _no, ...rest } = h;
  hosts.store.emit('host', { ...rest, ...kept });
}
