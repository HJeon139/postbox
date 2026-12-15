// start.agentPlugin (shared/remote-protocol.mjs, #2315): the plugin an Antigravity turn runs with on a host.

import { bool, clip, fields, list, unique, utf8Bytes } from './remote-protocol-checks.mjs';
import { REMOTE_LIMITS } from './remote-protocol-constants.mjs';

const PART = '[A-Za-z0-9_][A-Za-z0-9._-]*';
// lint-allow regex: PART is a constant of this file.
const NAME_RE = new RegExp(`^${PART}$`);
// lint-allow regex: PART is a constant of this file.
const PATH_RE = new RegExp(`^${PART}(?:/${PART}){0,5}$`);

/**
 * { name, files, hook }: agy reads a plugin only from the folder it starts in, so the daemon makes a folder of that name
 * under ~/postbox-work for agy to start in, writes the files there under .agents/plugins/postbox, and removes the plugin
 * when the turn ends. The turn’s `folder` stays where the agent works. hook: the daemon adds hooks.json itself, naming
 * the hook it has, and starts nothing unless that hook answers, since agy allows a call whose hook fails.
 * @param {any} v
 */
export function checkAgentPlugin(v) {
  const at = 'start.agentPlugin';
  const e =
    fields(v, at, ['name', 'files', 'hook']) ||
    (typeof v.name === 'string' && NAME_RE.test(v.name) && v.name.length <= 200 ? '' : `${at}.name must be a plain folder name; got “${clip(v.name)}”.`) ||
    bool(v.hook, `${at}.hook`);
  return e || checkPluginFiles(v.files, `${at}.files`);
}

/** @param {any} files @param {string} at */
function checkPluginFiles(files, at) {
  let total = 0;
  return (
    list(files, at, REMOTE_LIMITS.pluginFiles, (/** @type {any} */ f, /** @type {number} */ i) => {
      const e = fields(f, `${at}[${i}]`, ['path', 'text']);
      if (e) return e;
      if (typeof f.path !== 'string' || !PATH_RE.test(f.path) || f.path === 'hooks.json')
        return `${at}[${i}].path must be a file’s path in the plugin, and not hooks.json, which the host writes; got “${clip(f.path)}”.`;
      if (typeof f.text !== 'string') return `${at}[${i}].text must be text.`;
      total += utf8Bytes(f.text);
      return total > REMOTE_LIMITS.fileBytes ? `${at} are over ${REMOTE_LIMITS.fileBytes} bytes in all.` : '';
    }) ||
    unique(
      files.map((/** @type {any} */ f) => f.path),
      at,
      'file',
    )
  );
}
