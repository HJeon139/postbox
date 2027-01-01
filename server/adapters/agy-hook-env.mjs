// The environment Antigravity’s PreToolUse hook reads (agy-hook.mjs), for each turn of the Antigravity adapter
// (antigravity-cli.mjs).

import { setupOf } from './setup.mjs';

/**
 * What the hook reads from its environment: its MCP server, the mode, the folders it may work in, the files it may
 * read, and the persona’s tools and publishing (#416).
 * @param {{ mcpUrl: string, persona: any, cwd: string, addDirs: string[], reads?: string[] }} o  reads: the files
 *   attached to the turn’s message (attached-files.mjs, #1307), and for an agent in its own worktree the project’s
 *   folder, which doesn’t change during a turn (#1709)
 */
export function agyHookVars({ mcpUrl, persona, cwd, addDirs, reads = [] }) {
  return {
    POSTBOX_MCP_URL: mcpUrl,
    // A turn here asks this Postbox. One started by an agent on a host would inherit that turn’s, and ask its shim.
    POSTBOX_AGY_TURN: '',
    POSTBOX_AGY_MODE: persona?.permissionMode ?? 'auto',
    // Not the folders it may only read (#338): the hook asks Postbox about those, which answers from the session as it
    // is now, not as it was at the turn’s start (#1074).
    POSTBOX_AGY_FOLDERS: JSON.stringify([cwd, ...addDirs]),
    POSTBOX_AGY_READS: JSON.stringify(reads),
    POSTBOX_AGY_TOOLS: JSON.stringify(Array.isArray(persona?.tools) ? persona.tools : []),
    POSTBOX_AGY_PUBLISH: setupOf(persona).canPublish ? '1' : '',
  };
}
