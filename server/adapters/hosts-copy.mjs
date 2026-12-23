// Whether an agent works in a copy of a project that came from a host: a temporary agent on this computer whose parent is
// on a host (#2592; designs/architecture/child-sessions.md, “On another computer”, the sixth security rule). Its harness
// then starts with the project’s own settings off, by each harness’s own flag, since a task from the host can ask it to
// write one there itself: it has only the grants Postbox records for its parent here.

/** @param {any} persona */
export const fromHostsCopy = (persona) => Boolean(persona?.child?.back?.hostId) && !persona?.remote;

/**
 * Why a child here of an agent on a host can’t run on a harness that has no way to leave a project’s setup unloaded, or
 * null. Antigravity loads a plugin’s rules and hooks from every folder it’s given, not only the one it starts in, so it’s
 * refused, the owner’s decision of 23 December 2026, until Antigravity has a way.
 * @param {{ backend: string, moved: boolean, parent: any, at: any }} o
 */
export function hostsCopyRefusal({ backend, moved, parent, at }) {
  if (backend !== 'antigravity-cli' || !moved || !parent?.remote || at?.remote) return null;
  return 'Antigravity loads a project’s own setup from every folder it’s given, and this copy came from a host, so an Antigravity agent from a host can’t start here. Start it on Claude Code, Codex or Kiro.';
}
