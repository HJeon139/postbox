// Antigravity’s Auto (#2502): agy’s own auto mode decides every call, as Claude Code’s and Codex’s do. Postbox starts agy
// with --mode auto (agy-args.mjs) and doesn’t police its permissions: the persona’s Tools and publishing don’t bind it here,
// since the harness decides (the owner, 18 December 2026). Postbox’s PreToolUse hook (agy-hook.mjs) keeps only what protects
// Postbox, and never asks the person. Its answers are three (https://antigravity.google/docs/hooks):
// - allow, which hands the call on to agy’s “normal permission checks”: its terminal sandbox, its review of a command that
//   would leave it, and your own allow, ask and deny rules (https://antigravity.google/docs/cli/modes). What agy would
//   ask about is refused headless (https://antigravity.google/docs/cli/headless), and a tool a later agy adds goes the same
//   way. Where agy’s Auto isn’t available, agy runs its default mode, and Postbox adds nothing;
// - deny, for an edit tool’s edit of Postbox’s plugin, this hook’s code or agy’s settings, or another conversation’s notes
//   (agy-hook.mjs’s refusedOutright), and for permission_prompt, which is the hook’s alone;
// - auto_approve, on a host, for Postbox’s own MCP server, which agy would otherwise ask about (“approves when the
//   default policy would otherwise prompt”, honoring your own rules). A host’s settings are never written, so Auto there
//   needs an agy that knows auto_approve: 1.5.7, whose changelog names it, or newer (agy-remote.mjs). On your computer
//   the allow rule in your agy settings lets Postbox’s tools through (agy-settings.mjs), so the hook answers allow.

import { isPublishingTool } from '../../../shared/publishing-tools.mjs';

/** Postbox’s own MCP server, as agy names it in call_mcp_tool. */
export const OWN_SERVER = new Set(['postbox_postbox', 'postbox']);
const MCP_CALLS = new Set(['call_mcp_tool', 'list_resources', 'read_resource']);

/**
 * One call’s answer in Auto: allow, deny with a reason, or auto_approve. Never ask.
 * @param {string} name  lowercased @param {any} args
 * @param {{ own: string | null, onHost: boolean }} o  own: why an edit tool’s call touches Postbox’s own files, or null
 *   (agy-hook.mjs’s refusedOutright); onHost: the hook runs beside agy on a remote host
 * @returns {{ decision: 'allow' | 'auto_approve' } | { decision: 'deny', reason: string }}
 */
export function decideAuto(name, args, { own, onHost }) {
  if (own) return { decision: 'deny', reason: own };
  const ownServer = MCP_CALLS.has(name) && OWN_SERVER.has(String(args?.ServerName ?? ''));
  if (ownServer && String(args?.ToolName ?? '') === 'permission_prompt')
    return { decision: 'deny', reason: 'Postbox’s permission_prompt tool is only for the PreToolUse hook.' };
  return ownServer && onHost ? { decision: 'auto_approve' } : { decision: 'allow' };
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
