#!/usr/bin/env node
// Antigravity CLI PreToolUse hook (#370): runs before every tool call. In Ask me and Accept edits agy starts with
// --dangerously-skip-permissions, and the hook allows safe calls for the mode, denies edits to Postbox’s plugin, this
// script or ~/.gemini/antigravity-cli, and asks the person through Postbox’s permission_prompt MCP tool for the rest. In
// Auto agy starts with --mode auto and its own auto mode decides: the hook only refuses what Postbox owns, and never asks
// (agy-auto.mjs, #2502). In Run everything it holds the persona’s limits (agy-bypass.mjs).
// On a remote host (#2315) the same script runs beside agy there, told its turn by POSTBOX_AGY_TURN, and asks through the
// turn’s shim (agy-hook-ask.mjs).
// Fails closed to { decision: "deny", reason } on any error; never outputs ask, force_ask or empty stdout, which agy
// fails open on under --dangerously-skip-permissions. Its answers are allow, deny and, in Auto, auto_approve.

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { POSTBOX_SERVER } from '../../../shared/postbox-server.mjs';
import { cutText } from '../../../shared/text-parts.mjs';
import { decideAuto, OWN_SERVER, personaOf, publishingCall } from './agy-auto.mjs';
import { CODE_TOOLS, decideBypass, TURN_TOOLS } from './agy-bypass.mjs';
import { recordGroup } from './agy-group.mjs';
import { askShim, HOOK_TIMEOUT_S, mcpPost } from './agy-hook-ask.mjs';
import { commandFolder, isProtectedPath, leadsInto, notesOf, PATH_FIELDS, pathArgs, realTarget, tidyPath, unclearName } from './agy-paths.mjs';
import { stepId } from './agy-step.mjs';

export const HOOK_SCRIPT = fileURLToPath(import.meta.url);
/** How Antigravity asks (adapter.mjs’s capabilities): through permission_prompt, from this hook, by its stream’s step id (#907). */
export const HOOK_PROMPTS = Object.freeze({ promptTool: true, promptHook: true });

export const WRITE_TOOLS = new Set(['write_file', 'write_to_file', 'edit_file', 'replace_file_content', 'multi_replace_file_content']);
export const READ_TOOLS = new Set(['read_file', 'view_file', 'list_dir', 'find_by_name', 'grep_search']);
// agy’s own folders a model reads with no card: its MCP tools’ schemas and its notes (agy-tools.mjs’s AGY_FILE), and
// its builtin skills and guide, which a model read unprompted in a UAT: a card nobody can usefully judge (#1074).
const AGY_READABLE = ['mcp', 'brain', 'builtin'];
const MCP_TOOLS = new Set(['call_mcp_tool', 'list_resources', 'read_resource']);
/** The tools decided by what their parameters hold. Another’s own schema may spell a name its own way, as `path`. */
const DECIDED_BY_NAME = new Set([...WRITE_TOOLS, ...READ_TOOLS, ...MCP_TOOLS, 'run_command']);
const SUBAGENT_TOOLS = new Set(['invoke_subagent', 'define_subagent', 'send_message', 'manage_subagents', 'manage_task']);
// A command that names Antigravity’s plugin, this hook or agy’s settings: always a card, flagged.
export const PROTECTED_CMD = /\.agents\b|agy-hook\.mjs\b|\.gemini[\\/]antigravity-cli\b/i;
/** What a card for such a command says first (#907’s check holds a prompt to it). */
export const PROTECTED_WARNING = 'Touches Antigravity’s plugin, hook or settings';
const NAME_ONCE = 'Make the call again with each parameter named once, spelled as the tool’s schema spells it.';
const PUBLISH_OFF = 'This agent can’t publish outside Postbox (its persona’s “Can publish outside Postbox” is off), so Postbox refused this tool.';

export { HOOK_TIMEOUT_S, isProtectedPath, mcpPost };

/**
 * A command without the paths of the agent’s own notes, agy’s brain/<conversation>/, which it may read and write without a
 * card; what’s left is tested for agy’s other files. The id is the one agy gave the hook, as a plain name, never the
 * command’s; a command that climbs with .. keeps every path.
 * @param {string} command @param {unknown} conversation
 */
function besidesNotes(command, conversation) {
  if (typeof conversation !== 'string' || !/^[\w-]+$/.test(conversation) || command.includes('..')) return command;
  return command.replaceAll(`.gemini/antigravity-cli/brain/${conversation}/`, '');
}

/**
 * Why a call is refused whatever the mode, or null. One that names a parameter unclearly is refused rather than asked
 * about: no card could show what it would do, and the agent can make the call again at once.
 * Run everything with Shell and Web on may edit Postbox’s running code and agy’s files: a command reaches them anyway.
 * @param {string} name @param {any} args @param {{ cwd: string, scriptPath: string, home: string, canPublish: boolean, free: boolean, notes: string | null }} where
 */
function refusedOutright(name, args, { cwd, scriptPath, home, canPublish, free, notes }) {
  const unclear = unclearName(args, DECIDED_BY_NAME.has(name));
  if (unclear !== null) return `Postbox can’t tell what this call’s “${cutText(unclear, 40)}” is. ${NAME_ONCE}`;
  if (MCP_TOOLS.has(name) && OWN_SERVER.has(String(args.ServerName ?? '')) && String(args.ToolName ?? '') === 'permission_prompt')
    return 'Postbox’s permission_prompt tool is only for the PreToolUse hook.';
  if (!free && WRITE_TOOLS.has(name) && protectedWrite(args, { cwd, scriptPath, home, notes }))
    return 'Postbox doesn’t allow editing Antigravity’s plugin, hook or settings files.';
  return !canPublish && publishingCall(name, args) ? PUBLISH_OFF : null;
}

/**
 * Classifies one Antigravity tool call for the persona’s mode: 'allow', 'deny' (with reason), 'ask' (with the Claude
 * Code toolName and input that Postbox’s permission card expects), or in Auto 'auto_approve' (agy-auto.mjs). Auto never asks.
 * @param {any} event
 * @param {{ mode?: string, folders?: string[], reads?: string[], cwd?: string, scriptPath?: string, home?: string, tools?: string[], canPublish?: boolean }} [opts]
 *   tools and canPublish: the persona’s (agy-auto.mjs, personaOf, #416); reads: files it may read and nothing more, those
 *   attached to the turn’s message (attached-files.mjs, #1307)
 */
export function decideAgyTool(
  event,
  { mode = 'ask', folders = [], reads = [], cwd = process.cwd(), scriptPath = HOOK_SCRIPT, home = homedir(), tools = [], canPublish = false } = {},
) {
  const name = `${event?.toolCall?.name ?? ''}`.trim().toLowerCase();
  const args = event?.toolCall?.args && typeof event.toolCall.args === 'object' ? event.toolCall.args : {};
  if (!name) return { decision: 'deny', reason: 'Postbox’s Antigravity hook received no tool name.' };
  const free = mode === 'bypass' && ['shell', 'web.fetch'].every((t) => tools.includes(t));
  const notes = notesOf(home, event?.conversationId);
  const refused = refusedOutright(name, args, { cwd, scriptPath, home, canPublish, free, notes });
  if (refused) return { decision: 'deny', reason: refused };
  const mcp = MCP_TOOLS.has(name);
  const server = String(args.ServerName ?? '');
  const tool = String(args.ToolName ?? '');
  if (mode === 'bypass') return decideBypass(name, { tools }, args);
  if (mode === 'auto') {
    const namesAgy = touchesAgy(name, args, { cwd, scriptPath, home, notes, conversation: event?.conversationId });
    return decideAuto(name, args, { tools, namesAgy, edits: WRITE_TOOLS.has(name) ? pathArgs(args) : [], cwd, home });
  }
  const command = name === 'run_command' ? String(args.CommandLine ?? '') : '';
  // Its own notes are a folder of its own, as its working folder is.
  const roots = /** @type {string[]} */ ([...(folders.length ? folders : [cwd]), ...(notes ? [notes] : [])].map((f) => realTarget(f, cwd)).filter(Boolean));
  if (mcp) {
    if (server === 'postbox_postbox') return { decision: 'allow' };
    const input = args.Arguments && typeof args.Arguments === 'object' ? args.Arguments : {};
    return { decision: 'ask', toolName: `mcp__${server || 'mcp'}__${tool || name}`, input };
  }
  if (SUBAGENT_TOOLS.has(name) || TURN_TOOLS.has(name)) return { decision: 'allow' };
  if (WRITE_TOOLS.has(name)) return decideWrite(name, args, { mode, roots, cwd, scriptPath, home, notes });
  if (READ_TOOLS.has(name)) return decideRead(args, { roots: [...roots, ...readable(reads, cwd)], cwd, home });
  if (name === 'run_command') {
    const summary = String(args.toolSummary ?? '').trim();
    const warn = PROTECTED_CMD.test(command) ? PROTECTED_WARNING : '';
    const description = warn && summary ? `${warn} — ${summary}` : warn || summary;
    return { decision: 'ask', toolName: 'Bash', input: { command, ...(description ? { description } : {}) } };
  }
  if (name === 'search_web') return { decision: 'ask', toolName: 'WebSearch', input: { query: String(args.query ?? args.Query ?? '') } };
  if (name === 'read_url_content') return { decision: 'ask', toolName: 'WebFetch', input: { url: String(args.Url ?? args.url ?? '') } };
  return { decision: 'ask', toolName: name, input: args };
}

/**
 * Whether a command, or another of agy’s tools that run code, names Antigravity’s files besides the agent’s own notes, or
 * runs among them: in the folder its `Cwd` names, or one that can’t be told.
 * @param {string} name @param {any} args @param {{ cwd: string, scriptPath: string, home: string, notes: string | null, conversation: unknown }} where
 */
function touchesAgy(name, args, { cwd, scriptPath, home, notes, conversation }) {
  const runsIn = name === 'run_command' ? commandFolder(args, cwd) : cwd;
  if (runsIn === null) return true;
  if (runsIn !== cwd && (PROTECTED_CMD.test(runsIn) || isProtectedPath(runsIn, { cwd, scriptPath, home, notes }))) return true;
  return namesAgyFiles(name, args, name === 'run_command' ? String(args.CommandLine ?? '') : '', conversation);
}

/**
 * Whether a command, or what another of agy’s tools that run code is given (`schedule`’s prompt, `sed_file`’s path), names
 * Antigravity’s files, besides the agent’s own notes. @param {string} name @param {any} args @param {string} command @param {unknown} conversation
 */
function namesAgyFiles(name, args, command, conversation) {
  if (name === 'run_command') return PROTECTED_CMD.test(besidesNotes(command, conversation));
  return CODE_TOOLS.has(name) && PROTECTED_CMD.test(besidesNotes(JSON.stringify(args), conversation));
}

/** @param {any} args @param {{ cwd: string, scriptPath: string, home: string, notes?: string | null }} where */
function protectedWrite(args, { cwd, scriptPath, home, notes = null }) {
  const paths = pathArgs(args);
  return !paths.length || paths.some((p) => isProtectedPath(p, { cwd, scriptPath, home, notes }));
}

/**
 * An edit: refused when any path it names is Antigravity’s own, and with no card in Accept edits only when every one
 * stays in the agent’s folders (#1074), else a card about the first that doesn’t.
 */
function decideWrite(name, args, { mode, roots, cwd, scriptPath, home, notes }) {
  const paths = pathArgs(args);
  if (protectedWrite(args, { cwd, scriptPath, home, notes }))
    return { decision: 'deny', reason: 'Postbox doesn’t allow editing Antigravity’s plugin, hook or settings files.' };
  const asks = /** @type {string[]} */ (paths).find((p) => !leadsInto(p, roots, { cwd, home }));
  if (!asks && mode === 'acceptEdits') return { decision: 'allow' };
  return { decision: 'ask', toolName: name.startsWith('write') ? 'Write' : 'Edit', input: { file_path: tidyPath(String(asks ?? paths[0])) } };
}

/** The attached files a read may name with no card, each as it really is. @param {unknown} reads @param {string} cwd */
const readable = (reads, cwd) =>
  /** @type {string[]} */ (
    (Array.isArray(reads) ? reads : [])
      .filter((f) => typeof f === 'string')
      .map((f) => realTarget(f, cwd))
      .filter(Boolean)
  );

/**
 * A read: with no card when every path it names leads into the agent’s folders or agy’s own (#1074), else a card about
 * the first that doesn’t, naming in paths every one that doesn’t when there are more, so allowing it allows what the
 * card shows (read-folders.mjs’s readPaths). A read in a folder saved as readable asks too: Postbox answers it with no
 * card from the session as it is now (inReadFolder), where the hook’s environment is the turn’s start, so a folder
 * removed mid-turn would still be read (#1074).
 */
function decideRead(args, { roots, cwd, home }) {
  const paths = pathArgs(args);
  if (!paths.length || paths.some((p) => typeof p !== 'string')) return { decision: 'ask', toolName: 'Read', input: { file_path: '' } };
  const agyDirs = AGY_READABLE.map((d) => realTarget(join(home, '.gemini', 'antigravity-cli', d), '/'));
  const dirs = /** @type {string[]} */ ([...roots, ...agyDirs]);
  const outside = /** @type {string[]} */ (paths).filter((p) => !leadsInto(p, dirs, { cwd, home })).map(tidyPath);
  if (!outside.length) return { decision: 'allow' };
  return { decision: 'ask', toolName: 'Read', input: { file_path: outside[0], ...(outside.length > 1 ? { paths: outside } : {}) } };
}

/** @param {any} check @param {any} args @param {any} updatedInput @param {{ cwd: string, scriptPath: string, home: string, notes?: string | null }} where */
function buildOverwrite(check, args, updatedInput, { cwd, scriptPath, home, notes = null }) {
  if (!updatedInput || typeof updatedInput !== 'object') return null;
  if (check.toolName === 'Bash' && typeof updatedInput.command === 'string' && updatedInput.command !== args?.CommandLine)
    return { ...args, CommandLine: updatedInput.command };
  if ((check.toolName === 'Write' || check.toolName === 'Edit' || check.toolName === 'Read') && typeof updatedInput.file_path === 'string') {
    if (check.toolName !== 'Read' && isProtectedPath(updatedInput.file_path, { cwd, scriptPath, home, notes })) return 'denied';
    if (updatedInput.file_path === check.input.file_path) return null;
    // Back in the field the card was about, of the paths the call names (#1074).
    const named = (/** @type {string} */ k) => typeof args?.[k] === 'string' && tidyPath(args[k]) === check.input.file_path;
    const key = PATH_FIELDS.find(named) ?? PATH_FIELDS.find((k) => k in (args ?? {})) ?? 'Path';
    return { ...args, [key]: updatedInput.file_path };
  }
  return null;
}

function resolveHookContext(event, cwd, env) {
  const mode = env.POSTBOX_AGY_MODE || 'ask';
  let folders = [];
  try {
    folders = JSON.parse(env.POSTBOX_AGY_FOLDERS || '[]');
  } catch {
    folders = [];
  }
  if (!Array.isArray(folders) || !folders.length) folders = Array.isArray(event?.workspacePaths) && event.workspacePaths.length ? event.workspacePaths : [cwd];
  let reads = [];
  try {
    reads = JSON.parse(env.POSTBOX_AGY_READS || '[]');
  } catch {
    reads = [];
  }
  let mcpUrl = env.POSTBOX_MCP_URL || '';
  if (!mcpUrl) {
    try {
      const cfg = JSON.parse(readFileSync(join(cwd, '.agents', 'plugins', POSTBOX_SERVER, 'mcp_config.json'), 'utf8'));
      mcpUrl = String(cfg?.mcpServers?.[POSTBOX_SERVER]?.serverUrl ?? '');
    } catch {
      mcpUrl = '';
    }
  }
  return { mode, folders, reads, mcpUrl };
}

async function evaluateHook(stdinText, { cwd = process.cwd(), env = process.env, scriptPath = HOOK_SCRIPT, home = homedir(), fetchImpl = mcpPost }) {
  let event;
  try {
    event = JSON.parse(String(stdinText ?? ''));
  } catch {
    return { decision: 'deny', reason: 'Postbox’s Antigravity hook received invalid JSON on stdin.' };
  }
  const { mode, folders, reads, mcpUrl } = resolveHookContext(event, cwd, env);
  // A call’s relative paths are read from the folder agy says the agent’s commands run in.
  const from = typeof event?.cwd === 'string' && isAbsolute(event.cwd) ? event.cwd : cwd;
  const check = decideAgyTool(event, { mode, folders, reads, cwd: from, scriptPath, home, ...personaOf(env) });
  if (check.decision !== 'ask') return check;
  const turn = env.POSTBOX_AGY_TURN || '';
  if (!mcpUrl && !turn) return { decision: 'deny', reason: 'Postbox’s MCP URL is missing, so the hook couldn’t ask for permission.' };
  // The call’s id as the turn’s stream shows it, so Postbox holds the prompt to that call (#907).
  const step = { conversation_id: event?.conversationId, step_index: event?.stepIdx };
  if (typeof step.conversation_id !== 'string' || !step.conversation_id || !Number.isInteger(step.step_index))
    return { decision: 'deny', reason: 'agy didn’t say which step this call is, so Postbox’s hook couldn’t ask for permission.' };
  const requestId = `agy-hook-${randomUUID()}`;
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: requestId,
    method: 'tools/call',
    params: { name: 'permission_prompt', arguments: { tool_name: check.toolName, input: check.input, tool_use_id: stepId(step) } },
  });
  const res = turn ? await askShim(turn, body) : await fetchImpl(mcpUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  if (!res?.ok) return { decision: 'deny', reason: `Postbox returned HTTP ${res?.status ?? 'error'} for the permission request.` };
  const rpc = /** @type {any} */ (await res.json());
  if (rpc?.id !== requestId || rpc?.error || rpc?.result?.isError)
    return { decision: 'deny', reason: rpc?.error?.message || rpc?.result?.content?.[0]?.text || 'Postbox refused the permission request.' };
  const decision = JSON.parse(String(rpc?.result?.content?.[0]?.text ?? ''));
  if (decision?.behavior === 'allow') {
    const overwrite = buildOverwrite(check, event?.toolCall?.args ?? {}, decision.updatedInput, {
      cwd: from,
      scriptPath,
      home,
      notes: notesOf(home, event?.conversationId),
    });
    if (overwrite === 'denied') return { decision: 'deny', reason: 'Postbox doesn’t allow editing Antigravity’s plugin, hook or settings files.' };
    return overwrite ? { decision: 'allow', overwrite } : { decision: 'allow' };
  }
  if (decision?.behavior === 'deny')
    return {
      decision: 'deny',
      reason: typeof decision.message === 'string' && decision.message.trim() ? decision.message.trim() : 'The person didn’t allow this.',
    };
  return { decision: 'deny', reason: 'Postbox didn’t return an allow decision.' };
}

/**
 * Runs the PreToolUse hook on one stdin payload and writes (if writeOut is given) and returns the JSON decision.
 * Guaranteed by try/finally to emit only { decision: "allow", overwrite? }, { decision: "auto_approve" } or { decision: "deny", reason }.
 * @param {string} stdinText
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, scriptPath?: string, home?: string, fetchImpl?: typeof mcpPost, writeOut?: ((s: string) => void)|null }} [opts]
 */
export async function runAgyHook(
  stdinText,
  { cwd = process.cwd(), env = process.env, scriptPath = HOOK_SCRIPT, home = homedir(), fetchImpl = mcpPost, writeOut = null } = {},
) {
  /** @type {{ decision: string, reason?: string, overwrite?: Record<string, any> }} */
  let out = { decision: 'deny', reason: 'Postbox’s Antigravity hook failed before it could check this tool call.' };
  try {
    out = recordGroup(await evaluateHook(stdinText, { cwd, env, scriptPath, home, fetchImpl }), JSON.parse(stdinText), env);
  } catch (e) {
    out = { decision: 'deny', reason: `Postbox’s Antigravity hook hit an error: ${e?.message || 'unknown error'}` };
  } finally {
    if (!out || !['allow', 'auto_approve', 'deny'].includes(out.decision))
      out = { decision: 'deny', reason: 'Postbox’s Antigravity hook produced an invalid decision.' };
    else if (out.decision === 'deny')
      out = { decision: 'deny', reason: typeof out.reason === 'string' && out.reason.trim() ? out.reason.trim() : 'Postbox didn’t allow this tool call.' };
    else if (out.decision === 'auto_approve') out = { decision: 'auto_approve' };
    else out = out.overwrite && typeof out.overwrite === 'object' ? { decision: 'allow', overwrite: out.overwrite } : { decision: 'allow' };
    writeOut?.(`${JSON.stringify(out)}\n`);
  }
  return out;
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  let raw = '';
  try {
    for await (const chunk of process.stdin) raw += chunk;
  } catch {
    raw = '';
  }
  await runAgyHook(raw, { writeOut: (s) => process.stdout.write(s) });
}
