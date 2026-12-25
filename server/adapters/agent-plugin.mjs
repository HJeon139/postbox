// Postbox’s own Claude Code plugin (agent-plugin), whose skills every agent loads, here or on a host, each backend its
// own way (designs/architecture/agent-setup.md, “Postbox’s own skills”). A persona leaves out the ones it turned off
// (skill-config.mjs, postboxSkillsOn), and POSTBOX_AGENT_SKILLS=off leaves them all out, for a UAT baseline.

import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { hostPaths } from '../../shared/remote-protocol.mjs';

/** The plugin’s folder: .claude-plugin/plugin.json names it `postbox`, so its skills are `postbox:<name>`. */
export const AGENT_PLUGIN = join(import.meta.dirname, '..', '..', 'agent-plugin');

/**
 * The plugin’s copy on a host: the install keeps the repo’s layout under the version’s folder there.
 * @param {import('./adapter.mjs').RemoteContext} remote  ctx.remote, whose welcome names the host’s home
 */
function hostPlugin(remote) {
  const welcome = remote.welcome ?? remote.link?.welcome;
  return `${hostPaths(welcome.home, remote.version).code}/agent-plugin`;
}

/**
 * The plugin folders a Claude turn loads: this computer’s, or on a host its copy there; none when
 * POSTBOX_AGENT_SKILLS=off.
 * @param {NodeJS.ProcessEnv} [env] @param {import('./adapter.mjs').RemoteContext | null} [remote]  ctx.remote
 * @returns {string[]}
 */
export function agentPlugins(env = process.env, remote = null) {
  if (env.POSTBOX_AGENT_SKILLS === 'off') return [];
  return [remote ? hostPlugin(remote) : AGENT_PLUGIN];
}

/**
 * The plugin’s skills folder, one folder per skill, for a backend that doesn’t read Claude Code plugins: this
 * computer’s, or on a host its copy there; null when POSTBOX_AGENT_SKILLS=off.
 * @param {NodeJS.ProcessEnv} [env] @param {import('./adapter.mjs').RemoteContext | null} [remote]  ctx.remote
 * @returns {string | null}
 */
export function agentSkills(env = process.env, remote = null) {
  if (env.POSTBOX_AGENT_SKILLS === 'off') return null;
  return remote ? `${hostPlugin(remote)}/skills` : join(AGENT_PLUGIN, 'skills');
}

/**
 * The files of the named skills, by their path in the skills folder with forward slashes, for a backend that gets a
 * copy (Antigravity); none when POSTBOX_AGENT_SKILLS=off.
 * @param {string[]} names  the skills’ folders, the ones the persona keeps on (postboxSkillsOn in skill-config.mjs)
 * @param {NodeJS.ProcessEnv} [env] @returns {Promise<Record<string, string>>}
 */
export async function agentSkillFiles(names, env = process.env) {
  const dir = agentSkills(env);
  if (!dir) return {};
  const paths = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  const files = {};
  for (const path of paths.sort()) {
    const rel = relative(dir, path).split(sep).join('/');
    if (names.includes(rel.split('/')[0])) files[rel] = await readFile(path, 'utf8');
  }
  return files;
}
