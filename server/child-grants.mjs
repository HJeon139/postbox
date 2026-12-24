// What a child agent may do (#1614; designs/architecture/child-sessions.md, “Who it is, and what it may do”): what its
// parent may, as the parent is now, and never more. Its record holds a copy of its parent’s grants, changed whenever the
// parent’s are, and the conversation’s rules are read from its parent at each turn.

import { fromHostsCopy } from './adapters/hosts-copy.mjs';
import { copiesOf } from './child-worktree.mjs';
import { httpError } from './helpers.mjs';
import { hostOf } from './remote/placement.mjs';

/** The persona fields that say what an agent may do. Its folder is its own worktree, and its model its own choice. */
export const GRANTS = Object.freeze(['permissionMode', 'tools', 'canPublish', 'usesHostSetup', 'allowRequested', 'mcpOff', 'skillsOff']);

/** @param {any} persona @returns {Record<string, any>} */
export const grantsOf = (persona) => Object.fromEntries(GRANTS.filter((k) => persona[k] !== undefined).map((k) => [k, persona[k]]));

/** @param {unknown[] | undefined} a @param {unknown[] | undefined} b  a list each, or none for no limit of its own */
const both = (a, b) => (a && b ? a.filter((x) => b.includes(x)) : (a ?? b));

/** @param {unknown[] | undefined} a @param {unknown[] | undefined} b  what each turns off */
const either = (a, b) => (a || b ? [...new Set([...(a ?? []), ...(b ?? [])])] : undefined);

/**
 * What a copy may do: the persona’s grants, never more than its parent’s, both as they are now (passGrants keeps it so).
 * @param {any} parent @param {any} copy @returns {Record<string, any>}
 */
export function narrowed(parent, copy) {
  const fields = {
    ...grantsOf(parent),
    permissionMode: parent.permissionMode === 'bypass' && copy.permissionMode === 'bypass' ? 'bypass' : 'auto',
    tools: both(copy.tools, parent.tools),
    canPublish: Boolean(parent.canPublish && copy.canPublish),
    // The host’s own setup only if both use it; calls asked for without a card only if both may.
    usesHostSetup: parent.usesHostSetup === false || copy.usesHostSetup === false ? false : parent.usesHostSetup,
    allowRequested:
      parent.allowRequested === undefined && copy.allowRequested === undefined ? undefined : Boolean(parent.allowRequested && copy.allowRequested),
    mcpOff: either(parent.mcpOff, copy.mcpOff),
    skillsOff: either(parent.skillsOff, copy.skillsOff),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

/** Every child here now: its session and its persona, as written. @param {any} rt @returns {{ se: any, persona: any }[]} */
export const children = (rt) =>
  Object.values(rt.store.pending.sessions())
    .map((/** @type {any} */ se) => ({ se, persona: rt.store.pending.persona(se.personaId) }))
    .filter(({ persona }) => persona?.child);

/** The children an agent’s sessions started, and theirs. @param {any} rt @param {string} personaId @returns {{ se: any, persona: any }[]} */
export function childrenOf(rt, personaId) {
  const own = children(rt).filter(({ persona }) => persona.child.parent === personaId);
  return own.flatMap((c) => [c, ...childrenOf(rt, c.persona.id)]);
}

/** A child’s worktree on this computer. One on a host has paths that mean nothing here, or something else. @param {any} persona @returns {import('./child-worktree.mjs').Place | null} */
const placeHere = (persona) => (hostOf(persona) ? null : (persona?.child?.place ?? null));

/**
 * The worktrees on this computer of the children here now, copies of a folder here: not one moved from another computer,
 * whose repositories are paths there (child-move.mjs). @param {any} rt @returns {import('./child-worktree.mjs').Place[]}
 */
export const placesOf = (rt) => children(rt).flatMap(({ persona }) => (persona?.child?.back ? [] : (placeHere(persona) ?? [])));

/** The children a session started, and theirs. @param {any} rt @param {string} sessionId @returns {any[]}  their sessions */
export function under(rt, sessionId) {
  const own = children(rt).filter(({ persona }) => persona.child.by === sessionId);
  return own.flatMap(({ se }) => [se, ...under(rt, se.id)]);
}

/** A persona as it is now: the one just changed, or as written. @param {any} rt @param {any} changed @param {string} id */
const latest = (rt, changed, id) => (id === changed.id ? changed : rt.store.pending.persona(id));

/** An agent’s grants changed: its children’s change with them, theirs by the same signal. @param {any} rt @param {any} persona */
export function passGrants(rt, persona) {
  for (const c of children(rt)) {
    const { parent, copyOf } = c.persona.child;
    if (parent !== persona.id && copyOf !== persona.id) continue;
    const from = latest(rt, persona, parent);
    // A copy of a room agent stays narrowed to its parent as either changes (child-copy.mjs). With that agent deleted, it
    // keeps what it had, narrowed again to its parent: never its parent’s whole grants.
    const copy = copyOf ? (latest(rt, persona, copyOf) ?? c.persona) : null;
    if (from) rt.personas.update(c.persona.id, copy ? narrowed(from, copy) : grantsOf(from));
  }
}

/** What a save changes for a session: all of it for the agent saved, and only what it may do for a child’s. @param {any} persona  the session’s @param {string} id  the agent saved @param {any} patch */
export const savedFor = (persona, id, patch) => ({ ...persona, ...(persona.id === id ? patch : grantsOf(patch)) });

/** A session’s rules or folders as a save would leave them, to see what it changes before it’s made. @typedef {{ id: string, rules?: any, addDirs?: string[] }} Saved */

const LISTS = /** @type {const} */ (['allow', 'ask', 'deny']);

/**
 * The rules the person made for this conversation, for one of its agents: a child has its parent’s, and its own from
 * cards answered for it. @param {any} rt @param {any} se @param {Saved} [saved]
 * @returns {{ allow: string[], ask: string[], deny: string[] }}
 */
export function rulesOf(rt, se, saved) {
  const persona = rt.store.pending.persona(se?.personaId);
  const up = persona?.child;
  const above = up && rt.store.pending.session(up.by);
  const own = (saved?.id === se?.id && saved?.rules) || se?.rules;
  const inherited = above ? rulesOf(rt, above, saved) : { allow: [], ask: [], deny: [] };
  // A parent on another computer’s allows and asks name what it may do there, with that computer’s paths: they stop at
  // the computer’s edge. Its denies still hold a child here, since they only take away (#2592).
  const parents = above && !sameComputerAbove(rt, persona) ? { ...inherited, allow: [], ask: [] } : inherited;
  return /** @type {any} */ (Object.fromEntries(LISTS.map((k) => [k, [...new Set([...parents[k], ...(own?.[k] ?? [])])]])));
}

/** The folders the person added for this conversation, the same way. @param {any} rt @param {any} se @param {Saved} [saved] @returns {string[]} */
export function addDirsOf(rt, se, saved) {
  const persona = rt.store.pending.persona(se?.personaId);
  const above = sameComputerAbove(rt, persona);
  const own = (saved?.id === se?.id && saved?.addDirs) || se?.addDirs;
  return [...new Set([...(above ? addDirsOf(rt, above, saved) : []), ...(own ?? [])])];
}

/** The folders the person let an agent read, the same way, and for a child the one its copy was made from. @param {any} rt @param {any} se @returns {string[]} */
export function readDirsOf(rt, se) {
  const persona = rt.persona(se.personaId);
  const above = sameComputerAbove(rt, persona);
  // The repositories its copy was made from, where they are on this computer: one moved here from another names its
  // parent’s, which are paths on that computer (child-move.mjs).
  const from = persona?.child?.back ? [] : (placeHere(persona)?.repos ?? []);
  return [...new Set([...(above ? readDirsOf(rt, above) : []), ...from, ...(se?.readDirs ?? [])])];
}

/**
 * The session that started a child, when it’s on the same computer: the folders a parent on another computer may read
 * or add are paths there, and mean nothing, or something else, here (#2592). @param {any} rt @param {any} persona
 */
function sameComputerAbove(rt, persona) {
  const up = persona?.child;
  const above = up && rt.store.pending.session(up.by);
  if (!above) return null;
  return hostOf(rt.store.pending.persona(above.personaId)) === hostOf(persona) ? above : null;
}

/**
 * The folders whose local settings an “Always allow” for an agent is saved in: its own. A child’s goes with it, so the
 * rule is saved in its parent’s folder, and in the copies of that at work now.
 * @param {any} rt @param {any} persona @param {any} project @param {any} adapter  its own @returns {Promise<string[]>}
 */
export async function ruleFolders(rt, persona, project, adapter) {
  if (fromHostsCopy(persona)) throw httpError(409, 'An agent working in a copy from a host reads no saved rules, so no folder keeps a rule for it.');
  let at = persona;
  while (at.child) at = rt.store.pending.persona(at.child.parent);
  if (at === persona) return [await adapter.folderFor(persona, project)];
  const folder = await rt.adapters.get(at.backend).folderFor(at, project);
  return [folder, ...copiesOf(placesOf(rt), folder)];
}
