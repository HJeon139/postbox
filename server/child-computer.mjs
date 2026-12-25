// Which computer a temporary agent runs on (#2592; designs/architecture/child-sessions.md, “On another computer”): its
// parent’s, unless `computer` names another, by the name the person sees for it. A host goes by its badge, its short
// name or the first part of its machine’s name, or the name one reached by an IP address gave itself (shared/host-badge.mjs),
// and the computer Postbox runs on by the first part of its own machine’s name (the owner, 23 December 2026, over a fixed word). Everything that asks where a child runs is
// then asked of that computer: the parent as it would be there.

import { hostname } from 'node:os';
import { badgeOf } from '../shared/host-badge.mjs';
import { hostOf } from './remote/placement.mjs';

/** The name an agent gives the computer Postbox runs on. @param {() => string} [machine] */
export const ownName = (machine = hostname) => machine().split('.')[0] || 'localhost';

/**
 * Every computer a child can run on, by name: this one first, then each host Postbox knows.
 * @param {any} rt @param {() => string} [machine] @returns {{ name: string, remote: { hostId: string } | null }[]}
 */
export function computers(rt, machine) {
  const hosts = Object.values(rt.s.hosts ?? {}).filter((/** @type {any} */ h) => !h.removed);
  return [{ name: ownName(machine), remote: null }, ...hosts.map((/** @type {any} */ h) => ({ name: badgeOf(h), remote: { hostId: h.id } }))];
}

/** The name of the computer an agent runs on. @param {any} rt @param {any} persona @param {() => string} [machine] */
export function nameOf(rt, persona, machine) {
  const hostId = hostOf(persona);
  return computers(rt, machine).find((c) => (c.remote?.hostId ?? null) === hostId)?.name ?? (hostId ? 'its host' : ownName(machine));
}

/**
 * Where a child of `parent` runs: `at` is its parent as it would be on that computer, and `moved` whether that isn’t its
 * parent’s; or why it can’t, naming the computers there are. @param {any} rt @param {unknown} computer @param {any} parent
 * @param {() => string} [machine] @returns {{ at: any, moved: boolean, name: string, no?: undefined } | { no: string }}
 */
export function computerOf(rt, computer, parent, machine) {
  if (computer == null || computer === '') return { at: parent, moved: false, name: nameOf(rt, parent, machine) };
  const all = computers(rt, machine);
  const asked = String(computer).trim().toLowerCase();
  const found = all.filter((c) => c.name.toLowerCase() === asked);
  const names = all.map((c, i) => (i === 0 ? `${c.name} (Postbox’s own)` : c.name)).join(', ');
  if (found.length > 1)
    return {
      no: `More than one computer is called “${computer}”. Give one of them a short name in its host settings, then name it by that. There are: ${names}.`,
    };
  if (!found.length) return { no: `There’s no computer called “${computer}”. There are: ${names}.` };
  const [{ remote, name }] = found;
  const moved = (remote?.hostId ?? null) !== hostOf(parent);
  return { at: moved ? { ...parent, remote } : parent, moved, name };
}
