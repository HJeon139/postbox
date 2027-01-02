// The claude CLI’s arguments for one turn (server/adapters/claude-code.mjs runs it; the header there lists them).

import { dirname } from 'node:path';
import { agentEnv } from '../../shared/agent-env.mjs';
import { FRESH_PROMPT_MIN, hostClaudeOf } from '../../shared/claude-version-check.mjs';
import { TOOL_DEFS } from '../../shared/mcp-tools.mjs';
import { terminalToolsEnv } from '../../shared/terminal-tools.mjs';
import { olderThan } from '../../shared/versions.mjs';
import { lintWantsReply } from '../checks.mjs';
import { withAllowRules, withAskRules } from '../permission-rules.mjs';
import { memoryRootFor } from './folder.mjs';
import { fromHostsCopy, settingSourcesOf } from './hosts-copy.mjs';
import { hostMemoryRoot } from './remote-turn.mjs';
import { deniedTools, effortOf, fromContext, modelOf, POSTBOX_REACT_TOOL, POSTBOX_SERVER, postboxServer, settingsFor, setupOf, writeRules } from './setup.mjs';
import { checkoutSteering, withSteering } from './steering.mjs';

/**
 * The tools after which Claude Code lets a turn end with no text (#1712, shared/terminal-tools.mjs): Postbox’s react,
 * and in a lint turn that asks for no reply, every tool of Postbox’s. Without them, Claude Code re-prompted such a
 * turn after define_term or update_block for “visible output”: a second model request, and a line like “I defined
 * Step 2 in the glossary” in the person’s conversation (#2519). A turn that goes on after the call runs as before.
 * @param {any} message  the turn’s
 */
export const quietTools = (message) =>
  message?.kind === 'lint' && !lintWantsReply(message) ? TOOL_DEFS.map((d) => `mcp__${POSTBOX_SERVER}__${d.name}`) : [POSTBOX_REACT_TOOL];

/**
 * The environment a local claude runs in: this process’s own, with the turn’s quietTools added to the tools after
 * which Claude Code lets a turn end quietly, kept with any the person set.
 * @param {any} message  the turn’s @param {Record<string, string | undefined>} [env]
 */
export const claudeEnv = (message, env = process.env) => quietTools(message).reduce(terminalToolsEnv, agentEnv(env));

// Every mode is passed explicitly: left out, Claude Code would take permissions.defaultMode from your own
// settings, or auto, and an agent you set to ask could end up not asking. (manual is the CLI’s name for default.)
const MODES = {
  auto: ['--permission-mode', 'auto'],
  ask: ['--permission-mode', 'manual'],
  acceptEdits: ['--permission-mode', 'acceptEdits'],
  bypass: ['--permission-mode', 'bypassPermissions'],
};

/**
 * Which Claude Code session the turn runs in: a new one with Postbox’s id, the same one resumed, or, for a topic
 * thread’s first turn, the conversation’s session forked at the message it branched from.
 * @param {string} sessionId @param {boolean} resume @param {{ claudeSessionId: string, uuid?: string }|null} fork
 */
function sessionArgs(sessionId, resume, fork) {
  if (fork) return ['--resume', fork.claudeSessionId, '--fork-session', ...(fork.uuid ? ['--resume-session-at', fork.uuid] : [])];
  return resume ? ['--resume', sessionId] : ['--session-id', sessionId];
}

/**
 * Postbox’s guide and tools as they are now, on every request (#2533). By default Claude Code records a conversation’s
 * system prompt and tools on its first request and sends that record again on every resume until a compaction, so a
 * resumed agent kept its first turn’s guide and tool schemas. Unchanged, they render to the same bytes, so the prompt
 * cache holds. Every turn passes it: a resume without it sends the record again.
 */
export const FRESH_PROMPT = ['--system-prompt-snapshot', 'off'];

/**
 * Whether the claude a turn runs on takes FRESH_PROMPT: on a host, the version its daemon reported; here, `version`,
 * the one found as Postbox started. One older than FRESH_PROMPT_MIN, or of a version not known, isn’t given it.
 * @param {any} ctx  the turn’s @param {string | null | undefined} version
 */
export function takesFreshPrompt(ctx, version) {
  const found = ctx.remote ? hostClaudeOf(ctx.remote.welcome ?? ctx.remote.link?.welcome)?.version : version;
  return typeof found === 'string' && olderThan(found, FRESH_PROMPT_MIN) === false;
}

/** The CLI arguments for one turn. Pure, so the tests can check them. */
/**
 * @param {{ persona: any, sessionId: string, resume: boolean, mcpUrl?: string, guide: string, addDirs?: string[],
 *           fork?: { claudeSessionId: string, uuid?: string }|null, allowOnce?: string[], rules?: { allow?: string[], ask?: string[], deny?: string[] },
 *           server?: Record<string, object>|null, denyPrompts?: boolean, memoryDir?: string|null, plugins?: string[],
 *           hostAllow?: string[], claudeMdExcludes?: string[] }} turn
 *   rules: the ones the person made for this conversation only (#66), passed every turn. server: Postbox’s server in
 *   place of the HTTP one at mcpUrl (a remote turn’s shim, shimServer). denyPrompts: --permission-prompts none in place
 *   of the prompt tool, so what would be asked is denied (a host’s denyPrompts, D2). memoryDir: the persona’s own memory
 *   folder (#208, setup.mjs’s memoryFolder). plugins: plugin folders to load, Postbox’s own (agent-plugin.mjs).
 *   claudeMdExcludes: the Postbox checkout’s steering the agent mustn’t load (server/adapters/steering.mjs)
 *   hostAllow: on a host, the rules the person always allowed for it there (#120, server/host-rules.mjs), sent as allow
 *   rules in --settings, as JSON data.
 *   lint-allow comment-length: the type of one function’s fifteen fields, and notes on the seven it can’t explain.
 */
export function claudeArgs({
  persona,
  sessionId,
  resume,
  mcpUrl = '',
  guide,
  addDirs = [],
  fork = null,
  allowOnce = [],
  rules = {},
  server = null,
  denyPrompts = false,
  memoryDir = null,
  plugins = [],
  hostAllow = [],
  claudeMdExcludes = [],
}) {
  const mode = persona.permissionMode in MODES ? persona.permissionMode : 'auto';
  const setup = setupOf(persona);
  const denied = [...deniedTools(persona), ...(rules.deny ?? [])];
  // With the persona’s own memory folder (#208), and ask rules for writes outside Postbox (#112), so each comes to a
  // card first, and the conversation’s own; on a host, the rules the person always allowed there (#120).
  const asks = withAskRules(settingsFor(persona, memoryDir), [...writeRules(persona), ...(rules.ask ?? [])]);
  // Not the Postbox checkout’s own AGENTS.md, for an agent working in the data folder inside it (#319).
  const settings = withSteering(withAllowRules(asks, hostAllow), claudeMdExcludes);
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    // Readable thinking, and subagents’ own messages, so Postbox can show what the agent is on.
    '--thinking-display',
    'summarized',
    '--forward-subagent-text',
    // Both always passed, as the permission mode is: left out, your own settings would decide (#60).
    '--model',
    modelOf(persona),
    '--effort',
    effortOf(persona),
    ...sessionArgs(sessionId, resume, fork),
    // Postbox’s server, next to your own; an Isolated persona loads Postbox’s only.
    '--mcp-config',
    JSON.stringify({ mcpServers: server ?? postboxServer(mcpUrl) }),
    ...(setup.usesHostSetup && !fromHostsCopy(persona) ? [] : ['--strict-mcp-config']),
    '--append-system-prompt',
    guide,
    // Postbox’s own tools never need asking: they only show things in the thread.
    '--allowedTools',
    'mcp__postbox',
    // Rules the person allowed once, after a refusal, for this turn only, and those for this conversation (#66).
    ...allowOnce,
    ...(rules.allow ?? []),
    // The person’s Claude Code setup (or the project’s only, when Isolated), with the default output style,
    // without the MCP servers the persona turned off, and without the tools it may not use: those that publish
    // or act outside Postbox, and its unticked Tools (server/adapters/setup.mjs).
    '--setting-sources',
    settingSourcesOf(persona, setup.usesHostSetup).join(','),
    '--settings',
    JSON.stringify(settings),
    ...(denied.length ? ['--disallowedTools', ...denied] : []),
    ...MODES[mode],
    ...addDirs.flatMap((d) => ['--add-dir', d]),
    // Postbox’s skills, beside the person’s own.
    ...plugins.flatMap((p) => ['--plugin-dir', p]),
    ...(mode === 'bypass' ? [] : denyPrompts ? ['--permission-prompts', 'none'] : ['--permission-prompt-tool', 'mcp__postbox__permission_prompt']),
  ];
}

/**
 * A run’s command line (claudeArgs, above), from its turn’s context: on a host, its memory folder
 * and its shim as Postbox’s server there.
 * A turn here, not on a host, keeps the checkout’s steering from an agent in the data folder (steering.mjs).
 * With FRESH_PROMPT for a claude that takes it. version: this computer’s claude (takesFreshPrompt); fresh, in its
 * place: whether to pass it.
 * @param {string} workRoot @param {{ ctx: any, cwd: string, id: string, resume: boolean, guide: string, addDirs: string[], fork: any, remote: any,
 *   version?: string | null, fresh?: boolean }} o
 */
export function runArgs(workRoot, { ctx, cwd, id, resume, guide, addDirs, fork, remote, version = null, fresh = takesFreshPrompt(ctx, version) }) {
  const args = claudeArgs({
    persona: ctx.persona,
    sessionId: id,
    resume,
    mcpUrl: ctx.mcpUrl,
    guide,
    addDirs,
    fork,
    ...fromContext(ctx, ctx.remote ? hostMemoryRoot(ctx.remote) : memoryRootFor(workRoot)),
    ...(remote ? { server: remote.server, denyPrompts: ctx.remote.settings?.denyPrompts === true } : {}),
    claudeMdExcludes: ctx.remote ? [] : checkoutSteering(cwd, dirname(workRoot)),
  });
  return fresh ? [...args, ...FRESH_PROMPT] : args;
}
