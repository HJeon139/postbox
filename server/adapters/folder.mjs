// The folder an agent works in, the same for every backend: its persona’s, else its project’s root folder (where
// sessions start, per designs/intent.md, “Agents and sessions”), else a workspace of its own. Its permission mode
// decides what it may change there.

import { statSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { memoryFolderName } from '../../shared/memory-folders.mjs';
import { storedFolder } from '../folder-path.mjs';
import { personaMemory } from './setup.mjs';

/** A single safe folder name under workRoot: no slashes, no leading/trailing dot, no `..`. */
const SAFE_WORKSPACE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/** @param {string} dir */
function isDir(dir) {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The id-based workspace folder name for a persona: `agent.<persona id>`, matching hosts’
 * `~/postbox-work/agent.<persona id>` (#1921, #2066). The dot keeps it apart from every legacy handle-named folder.
 * @param {{ id?: string, handle: string }} persona
 */
export const idLocalFolderName = (persona) => `agent.${memoryFolderName(persona.id || persona.handle)}`;

/**
 * An agent’s default local work folder when neither persona nor project names one: its recorded `workspace` name when
 * present and safe (either a carried-over legacy handle folder or its id folder, #2066), else `agent.<persona id>`.
 * @param {string} workRoot @param {{ id?: string, handle: string, workspace?: string }} persona
 */
export function defaultLocalFolder(workRoot, persona) {
  const saved = typeof persona?.workspace === 'string' && SAFE_WORKSPACE.test(persona.workspace) ? persona.workspace : '';
  return join(workRoot, saved || idLocalFolderName(persona));
}

/**
 * Records each pre-upgrade persona’s default local workspace folder once, by persona id (#2066): live personas first,
 * then retired ones. If a legacy `workspaces/<handle>` folder exists on disk and no other persona has claimed it, keep
 * it at that path so Claude Code’s path-keyed conversations stay intact; otherwise record `agent.<persona id>`. Every
 * persona (retired included) gets a fixed record so none can later claim a shared folder on restart. Skipped when
 * hosted or when the store has no folder on disk.
 * @param {import('../store.mjs').Store} store @param {boolean} [hosted]
 */
export function carryOverWorkspaces(store, hosted = false) {
  if (hosted || !store.dir) return;
  const workRoot = join(store.dir, 'workspaces');
  const personas = Object.values(store.state.personas ?? {});
  const claimed = new Set();
  for (const p of personas) if (p.workspace) claimed.add(p.workspace.toLowerCase());
  const ordered = personas.filter((p) => !p.workspace).sort((a, b) => Number(Boolean(a.retired)) - Number(Boolean(b.retired)));
  for (const p of ordered) {
    const key = String(p.handle ?? '').toLowerCase();
    const legacy = SAFE_WORKSPACE.test(p.handle) && !claimed.has(key) && isDir(join(workRoot, p.handle));
    const workspace = legacy ? p.handle : idLocalFolderName(p);
    claimed.add(workspace.toLowerCase());
    store.emit('persona', { ...p, workspace });
  }
}

/**
 * Which folder the agent works in, without making it: the one agentFolder makes. The admission rule compares it with a
 * live process’s (claude-live.mjs), so a message after the person changed the folder starts a process of its own.
 * @param {any} persona @param {any} project @param {string} workRoot
 */
export function folderOf(persona, project, workRoot) {
  return storedFolder(persona) || project?.folder || defaultLocalFolder(workRoot, persona);
}

/**
 * The agent’s folder, made if it’s missing. A folder that can’t be made fails the turn with its reason: a CLI
 * started in it would fail as ENOENT, the same code as a CLI that isn’t installed, and say so. A persona’s folder
 * stored before it was checked (#990), a relative one say, fails the turn too, and isn’t made: it would be made
 * under the folder Postbox was started from (storedFolder).
 * @param {{ id?: string, handle: string, folder?: string|null }} persona
 * @param {{ folder?: string|null } | null | undefined} project
 * @param {string} workRoot  where agents without a folder get one of their own
 * @returns {Promise<string>}
 */
export async function agentFolder(persona, project, workRoot) {
  const dir = folderOf(persona, project, workRoot);
  try {
    await mkdir(dir, { recursive: true });
  } catch (e) {
    throw new Error(
      `Postbox couldn’t open the folder ${dir} for @${persona.handle}: ${e.code ?? e.message}. Check that it exists and that you can write to it, or choose another folder for the project or the agent.`,
      { cause: e },
    );
  }
  return dir;
}

/**
 * The folder an agent works in as its adapter decides (folderFor), else, for one with none such as the mock, its
 * stored folder, checked (storedFolder), else its project’s, else null. It never throws: a refusal is a rejection.
 * @param {{ folderFor?: (persona: any, project: any) => Promise<string> } | null | undefined} adapter
 * @param {any} persona @param {{ folder?: string|null } | null | undefined} project
 * @returns {Promise<string|null>}
 */
export async function workFolder(adapter, persona, project) {
  if (adapter?.folderFor) return adapter.folderFor(persona, project);
  return storedFolder(persona) || project?.folder || null;
}

/**
 * Where personas’ own memory folders go on this computer (#208, setup.mjs’s memoryFolder): `memory` in the data
 * folder, beside the workspaces at workRoot.
 * @param {string} workRoot
 */
export const memoryRootFor = (workRoot) => join(dirname(workRoot), 'memory');

/**
 * Removes a deleted persona’s memory folders on this computer (#208), for the Claude Code adapter.
 * On a host they stay, in Postbox’s folder there: nothing removes a host’s files yet.
 * @param {string} workRoot @param {{ id?: string, handle: string }} persona
 */
export const forgetMemory = (workRoot, persona) => rm(personaMemory(memoryRootFor(workRoot), persona), { recursive: true, force: true });
