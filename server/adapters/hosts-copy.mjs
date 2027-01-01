// Whether an agent works in a copy of a project that came from a host: a temporary agent on this computer whose parent is
// on a host (#2592; designs/architecture/child-sessions.md, “On another computer”, the sixth security rule). Its harness
// then starts with the project’s own settings off, by each harness’s own flag, since a task from the host can ask it to
// write one there itself: it has only the grants Postbox records for its parent here.

import { HOST_SOURCES, ISOLATED_SOURCES } from './setup.mjs';

/**
 * Whether an agent runs here in a host’s copy: a child here of a host’s agent, or a child here of one, at any depth, whose
 * worktree is cut from that copy. @param {any} persona
 */
export const fromHostsCopy = (persona) => Boolean(persona?.child?.hostsCopy || persona?.child?.back?.hostId) && !persona?.remote;

/**
 * Whether a child would run here in a host’s copy: moved here from a host’s agent, or staying here with a parent that
 * runs in one. @param {any} parent @param {any} at  its parent as it would be where the child runs
 */
export const inHostsCopy = (parent, at) => !at.remote && (Boolean(parent.remote) || fromHostsCopy(parent));

/**
 * The settings sources an agent’s Claude Code loads, which Postbox reads its rules and hooks from too: in a host’s copy,
 * only the person’s own, or none when Isolated, as its turns start (claude-code-args.mjs). @param {any} persona
 * @param {boolean} usesHostSetup @returns {readonly string[]}
 */
export function settingSourcesOf(persona, usesHostSetup) {
  if (fromHostsCopy(persona)) return usesHostSetup ? ['user'] : [];
  return usesHostSetup ? HOST_SOURCES : ISOLATED_SOURCES;
}

/**
 * Why a child here of an agent on a host can’t run on a harness that has no way to leave a project’s setup unloaded, or
 * null. Antigravity loads a plugin’s rules and hooks from every folder it’s given, not only the one it starts in, so it’s
 * refused, the owner’s decision of 23 December 2026, until Antigravity has a way.
 * @param {{ backend: string, hostsCopy: boolean }} o  hostsCopy: whether it would run here in a host’s copy (inHostsCopy)
 */
export function hostsCopyRefusal({ backend, hostsCopy }) {
  if (backend !== 'antigravity-cli' || !hostsCopy) return null;
  return 'Antigravity loads a project’s own setup from every folder it’s given, and this copy came from a host, so an Antigravity agent from a host can’t start here. Start it on Claude Code, Codex or Kiro.';
}

/**
 * Throws, saying why, if an Antigravity turn here can’t start: checked at each turn too, since the agent’s harness can be
 * changed after its start. @param {any} persona
 */
export function refuseAgyTurn(persona) {
  const no = hostsCopyRefusal({ backend: 'antigravity-cli', hostsCopy: fromHostsCopy(persona) });
  if (no) throw new Error(no);
}

/**
 * The folders on this computer a turn gets besides its own: the project’s and those the person added (#66). An agent in
 * a host’s copy gets only those the person added to its own conversation: its host parent never had the project’s
 * folder here. @param {any} ctx @param {string} cwd @returns {string[]}
 */
export function folderGrantsOf(ctx, cwd) {
  const project = fromHostsCopy(ctx.persona) ? null : ctx.project?.folder;
  return [...new Set([project, ...(ctx.addDirs ?? [])])].filter((d) => d && d !== cwd);
}
