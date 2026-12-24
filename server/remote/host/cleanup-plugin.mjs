// The plugin an Antigravity turn runs with on this host (start.agentPlugin, #2315): written before its runner starts, in
// a folder of the conversation’s own under ~/postbox-work, where agy starts, and removed when the turn ends. agy reads
// Postbox’s server, rules and hook only from there. The turn folder keeps a record of it, so a daemon that restarted
// meanwhile still removes it. An interrupted turn’s stays until its conversation’s next turn replaces it, or the turn
// folder goes (logRetention).

import { spawn as nodeSpawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import { dirname } from 'node:path';
import { DIR_MODE, FILE_MODE } from '../../../shared/remote-protocol.mjs';
import { HOOK_SCRIPT } from './agy-hook.mjs';
import { agyHookCommand, agyHooksJson, probeAgyHook } from './agy-hook-check.mjs';
import { lstat, PLUGIN_RECORD, readJson, unlink, writeAtomic } from './cleanup-files.mjs';

/** @typedef {import('./cleanup-files.mjs').Cleanup} Cleanup */

/** Where agy reads a workspace plugin, under the folder it starts in (server/adapters/agy-plugin-record.mjs’s PLUGIN_DIR). */
const PLUGIN = '.agents/plugins/postbox';

/** Where a turn’s agy starts. @param {string} home @param {string} name  start.agentPlugin.name, a plain folder name */
export const pluginFolder = (home, name) => `${home === '/' ? '' : home}/postbox-work/${name}`;

/** The folders down to the plugin, the one agy starts in first. @param {string} cwd */
const levels = (cwd) => [cwd, `${cwd}/.agents`, `${cwd}/.agents/plugins`];

/**
 * Whether every folder down to the plugin is a real one or missing. The agent can write there, and through a link it
 * left, the plugin would be written, or deleted, somewhere else. @param {string} cwd
 */
async function ownFolders(cwd) {
  for (const dir of levels(cwd)) {
    const st = await lstat(dir);
    if (st && !st.isDirectory()) return false;
  }
  return true;
}

/**
 * Writes the turn’s plugin, in place of any its conversation’s last turn left, and with `hook` a hooks.json naming this
 * version’s own hook. agy allows a call whose hook fails, so a hook that doesn’t answer here starts nothing.
 * @param {Cleanup} cl @param {string} turn
 * @param {{ name: string, files: { path: string, text: string }[], hook: boolean, node: string, spawn?: typeof nodeSpawn }} plugin
 */
export async function writeAgentPlugin(cl, turn, { name, files, hook, node, spawn = nodeSpawn }) {
  const cwd = pluginFolder(cl.home, name);
  const dir = `${cwd}/${PLUGIN}`;
  if (!(await ownFolders(cwd))) throw new Error(`${cwd}/.agents leads somewhere else, so Postbox won’t write its Antigravity plugin there. Remove it.`);
  const command = hook ? agyHookCommand(HOOK_SCRIPT, node) : null;
  if (hook && !(command && (await probeAgyHook(HOOK_SCRIPT, { spawnImpl: spawn, node }))))
    throw new Error('Postbox’s permission hook didn’t answer on this host, and Antigravity would allow every call without it. Install Postbox there again.');
  await writeAtomic(cl, cl.p.turn(turn, PLUGIN_RECORD), JSON.stringify({ name }));
  await fsp.rm(dir, { recursive: true, force: true });
  // The turn it’s for, so only that turn’s end removes it.
  const all = [...files, { path: '.turn', text: turn }, ...(command ? [{ path: 'hooks.json', text: JSON.stringify(agyHooksJson(command), null, 2) }] : [])];
  for (const f of all) {
    await fsp.mkdir(dirname(`${dir}/${f.path}`), { recursive: true, mode: DIR_MODE });
    await fsp.writeFile(`${dir}/${f.path}`, f.text, { mode: FILE_MODE, flag: 'wx' });
  }
}

/** Removes the plugin a turn wrote, unless a later turn’s is there now, then the record. @param {Cleanup} cl @param {string} turn @param {string} turnFolder */
export async function dropAgentPlugin(cl, turn, turnFolder) {
  const record = `${turnFolder}/${PLUGIN_RECORD}`;
  const name = (await readJson(cl, record))?.name;
  if (typeof name === 'string' && /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name)) {
    const cwd = pluginFolder(cl.home, name);
    const dir = `${cwd}/${PLUGIN}`;
    const owner = await fsp.readFile(`${dir}/.turn`, 'utf8').catch(() => null);
    if (owner === turn && (await ownFolders(cwd))) {
      await fsp.rm(dir, { recursive: true, force: true });
      // Only if they’re empty: the agent may keep something of its own there. The folder agy starts in goes too, as its
      // conversation’s next turn makes it again, and nothing says when an agent has left for good.
      for (const d of levels(cwd).reverse()) await fsp.rmdir(d).catch(() => {});
    }
  }
  await unlink(cl, record);
}

/** Removes the empty folders agy started in that an earlier version left (#2230). @param {string} home */
export async function dropEmptyStarts(home) {
  const root = dirname(pluginFolder(home, 'agy'));
  for (const name of await fsp.readdir(root).catch(() => [])) if (name.startsWith('agy.')) await fsp.rmdir(`${root}/${name}`).catch(() => {});
}
