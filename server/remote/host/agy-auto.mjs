// Antigravity’s Auto (#2502): agy’s own auto mode decides each call, as Claude Code’s and Codex’s do. Postbox starts agy
// with --mode auto (agy-args.mjs), and this is all its PreToolUse hook (agy-hook.mjs) adds there. It never asks the
// person. Its answers are three (https://antigravity.google/docs/hooks):
// - allow, which hands the call on to agy’s “normal permission checks”: its terminal sandbox, its review of a command that
//   would leave it, and your own allow, ask and deny rules (https://antigravity.google/docs/cli/modes). What agy would
//   ask about is soft-denied headless (https://antigravity.google/docs/cli/headless): the step shows as refused, and the
//   agent is told. A tool a later agy adds goes the same way, so Postbox keeps no list of agy’s tools for Auto;
// - deny, for what only Postbox knows: the persona’s Tools checklist, Shell and Web, as Run everything holds them
//   (personaLimit), and with Shell off an edit in .git too, whose config and hooks can name a program git runs. A command,
//   or another of agy’s tools that run code, naming Antigravity’s plugin, this hook or agy’s settings (PROTECTED_CMD). The
//   rest Postbox owns is refused before this, in every mode (agy-hook.mjs’s refusedOutright): an edit of those files or
//   another conversation’s notes, permission_prompt, and publishing for a persona that can’t;
// - auto_approve, for Postbox’s own MCP server, which agy would otherwise ask about (“approves when the default policy
//   would otherwise prompt”, honoring your own rules). On your computer the allow rule in your agy settings does the same
//   (agy-settings.mjs); a host’s settings are never written.

import { isPublishingTool } from '../../../shared/publishing-tools.mjs';
import { personaLimit } from './agy-bypass.mjs';
import { readingsOf, realReadings } from './agy-paths.mjs';

/** Postbox’s own MCP server, as agy names it in call_mcp_tool. */
export const OWN_SERVER = new Set(['postbox_postbox', 'postbox']);
const MCP_CALLS = new Set(['call_mcp_tool', 'list_resources', 'read_resource']);
const PROTECTED = 'Postbox doesn’t let an agent run a command that touches Antigravity’s plugin, Postbox’s hook or agy’s settings.';
const GIT_EDIT = 'The person turned Shell off for this agent in Postbox, and an edit in .git can name a program git runs.';

/**
 * Whether a path is in a .git folder. Without case: macOS’s file system ignores it, so .GIT/config is .git/config there.
 * @param {string} p
 */
export const inGit = (p) =>
  String(p)
    .split(/[\\/]/)
    .some((s) => s.toLowerCase() === '.git');

/**
 * Whether a path leads into a .git folder, as written or where it leads, every way it may be read (readingsOf, realReadings).
 * @param {string} raw @param {string} cwd @param {string} home
 */
export const intoGit = (raw, cwd, home) => readingsOf(raw, cwd, home).some((at) => inGit(at) || realReadings(at).some(inGit));

/**
 * One call’s answer in Auto: allow, deny with a reason, or auto_approve. Never ask.
 * @param {string} name  lowercased @param {any} args
 * @param {{ tools: string[], namesAgy: boolean, edits: unknown[], cwd: string, home: string }} o
 *   namesAgy: a command or code tool names Antigravity’s own files (agy-hook.mjs); edits: the paths an edit tool names
 * @returns {{ decision: 'allow' | 'auto_approve' } | { decision: 'deny', reason: string }}
 */
export function decideAuto(name, args, { tools, namesAgy, edits, cwd, home }) {
  if (namesAgy) return { decision: 'deny', reason: PROTECTED };
  const limit = personaLimit(name, tools, args);
  if (limit) return limit;
  if (!tools.includes('shell') && edits.some((p) => typeof p !== 'string' || intoGit(p, cwd, home))) return { decision: 'deny', reason: GIT_EDIT };
  if (MCP_CALLS.has(name) && OWN_SERVER.has(String(args?.ServerName ?? ''))) return { decision: 'auto_approve' };
  return { decision: 'allow' };
}

/**
 * Whether an MCP call is one of the tools that publish outside Postbox (setup.mjs, PUBLISHING_TOOLS, the list Claude
 * Code’s --disallowedTools gets), which the hook refuses in every mode for a persona that can’t publish.
 * @param {string} name @param {any} args
 */
export const publishingCall = (name, args) => name === 'call_mcp_tool' && isPublishingTool(`mcp__${args?.ServerName ?? ''}__${args?.ToolName ?? ''}`);

/**
 * The persona’s tools and whether it may publish, as antigravity-cli.mjs passes them to the hook: POSTBOX_AGY_TOOLS,
 * a JSON list, and POSTBOX_AGY_PUBLISH, “1” when it may. Anything unreadable is no tools and no publishing.
 * @param {Record<string, string | undefined>} env @returns {{ tools: string[], canPublish: boolean }}
 */
export function personaOf(env) {
  let tools = [];
  try {
    tools = JSON.parse(env.POSTBOX_AGY_TOOLS || '[]');
  } catch {
    tools = [];
  }
  return { tools: Array.isArray(tools) ? tools.filter((t) => typeof t === 'string') : [], canPublish: env.POSTBOX_AGY_PUBLISH === '1' };
}
