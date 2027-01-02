// What a real agent loads from the person’s own Claude Code setup (#57), here and on a host, and what Postbox overrides
// in it (designs/architecture/agent-setup.md, “Setting sources” for what loads, “Output style” through “Model and
// effort” for each override); and where each adapter’s raw stream goes (recorderFor). An Isolated persona
// (usesHostSetup: false) loads the project’s settings only, and only Postbox’s MCP server (--strict-mcp-config).

import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { REFUSE_OTHER_SESSIONS } from '../../shared/claude-inbound.mjs';
import { LEAN, setupChoice, WITHOUT_CLAUDE_AI } from '../../shared/claude-setup.mjs';
import { asksForWrites } from '../../shared/hook-modes.mjs';
import { memoryFolderName } from '../../shared/memory-folders.mjs';
import { ownModel } from '../../shared/model-tiers.mjs';
import { POSTBOX_SERVER, POSTBOX_TIMEOUT_MS } from '../../shared/postbox-server.mjs';
import { isPublishingTool, PUBLISHING_TOOLS } from '../../shared/publishing-tools.mjs';
import { cutText } from '../../shared/text-parts.mjs';
import { agentPlugins } from './agent-plugin.mjs';
import { readRules } from './attached-files.mjs';
import { postboxSkillsOn, skillDenies, skillOverrides } from './skill-config.mjs';

// Shared with Antigravity’s hook, which runs on a host too; kept here for those that import them from this module.
export { isPublishingTool, POSTBOX_SERVER, POSTBOX_TIMEOUT_MS, PUBLISHING_TOOLS };
/**
 * Setting sources, as `--setting-sources` spells them. The permissions panel reads the
 * same ones (permission-rules.mjs, readRules; permission-hooks.mjs, readHooks).
 * @type {readonly ('user'|'project'|'local')[]}
 */
export const HOST_SOURCES = ['user', 'project', 'local'];
// Isolated keeps the project’s local file too: that’s where “Always allow” on a refusal card saves its rules
// (.claude/settings.local.json in the agent’s folder, server/permission-rules.mjs), so they keep working.
/** @type {readonly ('project'|'local')[]} */
export const ISOLATED_SOURCES = ['project', 'local'];

/**
 * The flag-settings overlay (`--settings`): it sits above user, project and local
 * settings. `outputStyle` is the settings key (code.claude.com/docs/en/output-styles); “default” is the
 * standard style, which adds no style instructions. Other sessions’ messages are refused (#2056).
 */
export const SETTINGS_OVERLAY = { outputStyle: 'default', ...REFUSE_OTHER_SESSIONS };

/** The model a real backend uses: the persona’s, else its harness’s own when it names none (or names the mock). */
export const modelOf = (persona) => (persona?.model && persona.model !== 'mock' ? String(persona.model) : ownModel(persona?.backend));
/**
 * A persona’s model that leaves the choice to its harness: Kiro’s own name for its router (`kiro-cli chat
 * --list-models` lists it), and for Codex no model at all, so Codex’s configuration decides. Codex offers it beside
 * the models its CLI lists, and alone when Postbox has no list, as when Codex is only on a host (#120).
 */
export const AUTO_MODEL = 'auto';

/** Effort levels, as `claude --effort <level>` spells them. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
/**
 * The effort a persona runs with when it names none: what Claude Code itself uses for claude-opus-5-5 with no
 * --effort and no effortLevel in the person’s settings. A real turn (claude 2.1.296) ran `printenv CLAUDE_EFFORT`,
 * which Claude Code sets to the turn’s effort, and it printed “medium”; with --effort high it printed “high”. The
 * stream itself doesn’t report effort: in print mode, init has no `effort` field.
 */
export const DEFAULT_EFFORT = 'medium';
export const effortOf = (persona) => (EFFORT_LEVELS.includes(persona?.effort) ? persona.effort : DEFAULT_EFFORT);

/**
 * Postbox’s react, by the full name Claude Code gives it: the server is registered as POSTBOX_SERVER on this computer
 * (postboxServer) and on a host (shimServer) alike. A turn whose last call is react may end with no text (#1712).
 */
export const POSTBOX_REACT_TOOL = `mcp__${POSTBOX_SERVER}__react`;
/**
 * The margin over the longest permission wait, in milliseconds: an hour. On a remote host (#120) the shim denies a prompt
 * at the host’s permissionWaitMax, so Claude Code’s own limit on the call must come later, or the agent would get “The
 * operation timed out” instead of the denial the card shows (C1).
 */
export const PERMISSION_WAIT_MARGIN_MS = 60 * 60 * 1000;
/** Postbox’s own server, as `--mcp-config` takes it. */
export const postboxServer = (mcpUrl) => ({ [POSTBOX_SERVER]: { type: 'http', url: mcpUrl, alwaysLoad: true, timeout: POSTBOX_TIMEOUT_MS } });
// alwaysLoad: Postbox’s tools are in the first prompt, so the agent doesn’t have to search for them.

/**
 * Postbox’s server for a turn on a remote host (#120): the host’s stdio shim, which the daemon ships, started by the
 * host’s node with the turn’s ID. A stdio server has no per-request timer (the docs’ env-vars page, MCP_TOOL_TIMEOUT), and
 * its `timeout` is the hard wall-clock limit on one call and, of at least 1000 ms, a floor under the 30-minute idle
 * window (C1). The docs’ MCP page spells a stdio entry { type: 'stdio', command, args, env }; alwaysLoad is on every
 * server type.
 * @param {{ command: string, args: string[], timeout: number }} o
 */
export const shimServer = ({ command, args, timeout }) => ({
  [POSTBOX_SERVER]: { type: 'stdio', command, args: [...args], alwaysLoad: true, timeout },
});

/**
 * The overlay for one persona. A lean one leaves out what claude.ai adds to the person’s setup (shared/claude-setup.mjs).
 * MCP servers it turned off go in `deniedMcpServers` ([{ serverName }]), the one denylist Claude Code merges from every
 * settings source; an Isolated persona loads no other server, so it needs none (designs/architecture/agent-setup.md,
 * “Your MCP servers”). memoryDir: the persona’s memory folder (memoryFolder), on every turn.
 * @param {any} persona @param {string|null} [memoryDir]
 */
export function settingsFor(persona, memoryDir = null) {
  const { usesHostSetup, mcpOff } = setupOf(persona);
  return {
    ...SETTINGS_OVERLAY,
    ...(setupChoice(persona) === LEAN ? WITHOUT_CLAUDE_AI : {}),
    ...(memoryDir ? { autoMemoryDirectory: memoryDir } : {}),
    ...(usesHostSetup && mcpOff.length ? { deniedMcpServers: mcpOff.map((serverName) => ({ serverName })) } : {}),
    // The user and project skills it turned off (#207).
    ...skillOverrides(persona),
    // In Ask me and Accept edits, a hook or mod that approves a call would skip Postbox’s ask rules for writes and the
    // permission prompt (#817), so hooks are off there. In this flag layer it holds against a `disableAllHooks: false`
    // in user, project or local settings; managed hooks still run. Auto (harness first, #961) and bypass add no such
    // ask rules, so the person’s hooks run, as in their terminal (#806). The same modes as writeRules (asksForWrites).
    ...(asksForWrites(persona?.permissionMode) ? { disableAllHooks: true } : {}),
  };
}

/**
 * The folder a persona keeps its auto memory in for a project (#208): `<root>/<persona id>/<project id>`, passed as
 * `autoMemoryDirectory` in the overlay, since Claude Code keys auto memory by working folder
 * (designs/architecture/agent-setup.md, “Each persona’s memory”).
 * @param {string} root  where memory folders go: Postbox’s data folder’s, or its folder on a host
 * @param {{ id?: string, handle: string }} persona @param {{ id?: string } | null | undefined} project
 */
export const memoryFolder = (root, persona, project) => `${personaMemory(root, persona)}/${memoryFolderName(project?.id || 'no-project')}`;

/** A persona’s memory folders for every project, which deleting it removes (Personas.remove, server/personas.mjs). */
export const personaMemory = (root, persona) => `${root}/${memoryFolderName(persona.id || persona.handle)}`;

/**
 * What both Claude adapters pass from a turn’s context: the rules the person allowed once or for this conversation
 * (#66), with reading the files attached to the turn’s message (#1307), or always for this persona on its host (#120), the persona’s own memory folder under `memoryRoot` (#208), and
 * Postbox’s plugin, with its skills: this computer’s, or on a host the copy its install ships (agent-plugin.mjs, #207).
 * @param {any} ctx @param {string} memoryRoot
 */
export const fromContext = (ctx, memoryRoot) => ({
  // The agent may also read each file attached to the message it’s answering (attached-files.mjs, #1307).
  allowOnce: [...(ctx.allowOnce ?? []), ...readRules(ctx.readFiles ?? [])],
  rules: ctx.rules ?? {},
  // A host turn’s, which Postbox keeps for that host (#120, server/host-rules.mjs); a turn here has none.
  hostAllow: ctx.remote?.allow ?? [],
  memoryDir: memoryFolder(memoryRoot, ctx.persona, ctx.project),
  // Left out when the persona turned off every one of its skills, so the agent isn’t told of them (skill-config.mjs).
  plugins: postboxSkillsOn(ctx.persona).length ? agentPlugins(process.env, ctx.remote) : [],
});

/**
 * Ask rules for calls that write outside Postbox (#112), passed in the settings overlay’s `permissions.ask` in Ask me
 * and Accept edits only (writeRules, #961): tools matched by the verb in their name, on every server, gh commands that
 * file or change issues, pull requests and releases, and git push (designs/architecture/agent-setup.md,
 * “Writes outside Postbox”). tests/write-guard.test.mjs checks which real tool names they catch, and that the only
 * Postbox tools they match are the asset writes, which pass with no card.
 */
const WRITE_VERBS = ['write', 'create', 'edit', 'upload', 'append', 'insert', 'delete', 'remove', 'patch', 'move', 'rename', 'copy', 'add', 'put', 'set'];
// update only on its own, after a prefix, at - or with one of these targets, since Postbox’s own update_block and
// update_app must never match: ask beats the allow rule for mcp__postbox.
const UPDATE_TARGETS = [
  'file',
  'document',
  'doc',
  'page',
  'issue',
  'pull_request',
  'comment',
  'post',
  'message',
  'record',
  'row',
  'item',
  'entry',
  'task',
  'ticket',
  'event',
  'card',
  'database',
  'sheet',
  'note',
  'block_children',
];
// Not add or set in camelCase: addressOf, settings and getAddress would ask.
const CAMEL = WRITE_VERBS.filter((v) => v !== 'add' && v !== 'set');
const word = (v) => `${v[0].toUpperCase()}${v.slice(1)}`;
/** The verb after a prefix, at _ or -: notion_create_page, issue_update, notion-create-pages, notion-update. */
const later = (v) => [`mcp__*__*_${v}`, `mcp__*__*_${v}_*`, `mcp__*__*-${v}`, `mcp__*__*-${v}-*`];
export const WRITE_TOOLS = [
  // A verb first: create_document and create-document, or in camelCase createIssue, which create* covers.
  ...WRITE_VERBS.flatMap((v) => (CAMEL.includes(v) ? [`mcp__*__${v}*`] : [`mcp__*__${v}`, `mcp__*__${v}_*`, `mcp__*__${v}-*`])),
  ...WRITE_VERBS.flatMap(later),
  // A verb later in camelCase: jiraCreateIssue, notionUpdatePage.
  ...CAMEL.map((v) => `mcp__*__*${word(v)}*`),
  'mcp__*__update',
  'mcp__*__update-*',
  ...later('update'),
  'mcp__*__*Update*',
  ...UPDATE_TARGETS.flatMap((t) => [`mcp__*__update_${t}`, `mcp__*__update${t.split('_').map(word).join('')}`]),
  ...['issue create', 'issue comment', 'issue edit', 'pr create', 'pr comment', 'pr edit', 'pr review', 'release create'].map((c) => `Bash(gh ${c}:*)`),
  'Bash(git push:*)',
  // A push behind git’s own options (git -C dir push, git --no-pager push), and any config set on the command line,
  // which can make another word a push (git -c alias.p=push p): each still sends commits outside (#830).
  'Bash(git -* push *)',
  // A trailing * matches the bare command only when it’s a rule’s one wildcard, so git -C . push needs its own.
  'Bash(git -* push)',
  'Bash(git -c *)',
  'Bash(git --config-env*)',
];

/**
 * The ask rules for writes outside Postbox, for a persona’s turn. Harness first (the person’s decision, 7 Nov 2026):
 * in Auto, none, so the harness decides and a card comes only when it asks; in Ask me and Accept edits, all of them;
 * in bypass, none. Auto is also what an unset or unknown mode runs as. The CLI and host turns both build from
 * this, and the person’s own ask rules are added beside it, in every mode.
 */
export const writeRules = (persona) => (asksForWrites(persona?.permissionMode) ? [...WRITE_TOOLS] : []);

/**
 * Tools that act outside Postbox’s record, denied for real backends unless the persona has `agents.outside`, since
 * they bypass the wake cap and the record of who woke whom (designs/architecture/agent-setup.md,
 * “Agents outside Postbox”).
 */
export const OUTSIDE_TOOLS = ['SendMessage', 'ListAgents', 'RemoteTrigger', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'Workflow'];

/**
 * The persona’s Tools checklist, as deny rules for real backends (#5): each id maps to the Claude Code tools it
 * stands for, and an id that isn’t ticked denies them (`--disallowedTools`). A ticked tool is not an allow rule: the
 * permission mode still decides (designs/architecture/agent-setup.md, “The Tools checklist”). No rule here may match
 * Postbox’s own MCP tools (mcp__postbox__*): deny beats allow.
 */
export const TOOL_RULES = /** @type {Record<string, string[]>} */ ({
  shell: ['Bash', 'Monitor'],
  'web.fetch': ['WebFetch', 'WebSearch', 'Monitor'],
  'agents.outside': OUTSIDE_TOOLS,
});
/**
 * Tool ids only real backends have, appended to the checklist that /api/state serves (server/seed.mjs’s
 * KNOWN_TOOLS holds the rest). Personas from before an id existed don’t have it, so its tools are denied.
 */
export const REAL_BACKEND_TOOLS = [['agents.outside', 'Message, schedule or start agents outside Postbox']];

/** What each tool id lets an agent do, in the words the agent guide uses when it’s turned off (#104). */
export const TOOL_WORDS = /** @type {Record<string, string>} */ ({
  shell: 'running commands',
  'web.fetch': 'fetching web pages or searching the web',
  'agents.outside': 'messaging, scheduling or starting agents outside Postbox, though not your harness’s own subagents',
});

/**
 * The tool ids a backend turns off for this persona: those in its rule map (TOOL_RULES, or the Kiro CLI’s) that
 * aren’t ticked. The agent never sees their tools, so the guide tells it which are off and why (#104).
 * @param {any} persona @param {Record<string, unknown>|null} [rules]  keyed by tool id; null for a backend that can’t turn tools off
 */
export function toolsOff(persona, rules = TOOL_RULES) {
  if (!rules) return [];
  const has = new Set(Array.isArray(persona?.tools) ? persona.tools : []);
  return Object.keys(rules).filter((id) => !has.has(id));
}

/** Every deny rule for a persona’s turn: the publishing tools unless it may publish, its unticked tools, and the skills it turned off. */
export function deniedTools(persona) {
  const { canPublish } = setupOf(persona);
  const has = new Set(Array.isArray(persona?.tools) ? persona.tools : []);
  const tools = Object.entries(TOOL_RULES).flatMap(([id, rules]) => (has.has(id) ? [] : rules));
  return [...new Set([...(canPublish ? [] : PUBLISHING_TOOLS), ...tools, ...skillDenies(persona)])];
}

// ── Raw streams ─────────────────────────────────────────────────────────────────────────────
// Each adapter hands every line its backend streams to recorderFor: it goes to POSTBOX_*_RECORD’s folder when that’s set
// (test fixtures, the UAT).

/** How much of a turn’s raw stream its context keeps, for a reply that ends empty (#485): its last lines, each bounded. */
const RAW_TAIL = 12;
const RAW_LINE = 1000;
/** The fields whose words a line’s shape keeps: what kind of event it is, and how it ended. */
const SHAPE_WORDS = new Set(['type', 'subtype', 'name', 'stop_reason', 'status', 'kind', 'operationType', 'sessionUpdate', 'terminal_reason']);

/** A value’s shape: other strings become their length, so no reply, file or secret a tool printed is kept. */
const shapeOf = (/** @type {unknown} */ v, depth = 0, key = '') => {
  if (typeof v === 'string') return SHAPE_WORDS.has(key) ? cutText(v, 60) : v.length;
  if (Array.isArray(v)) return depth > 3 ? `[${v.length}]` : v.slice(0, 8).map((x) => shapeOf(x, depth + 1));
  if (!v || typeof v !== 'object') return v;
  if (depth > 3) return '{…}';
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shapeOf(x, depth + 1, k)]));
};

/**
 * Keeps an event’s shape in the turn’s ctx.rawTail, when it has one, for an empty reply’s diagnosis (#485). The item
 * that keeps it is saved and sent to every page, so it holds kinds and sizes, never text.
 * @param {any} ctx @param {unknown} event  a parsed event, or a raw line
 */
export function keepShape(ctx, event) {
  const tail = Array.isArray(ctx.rawTail) ? ctx.rawTail : null;
  if (!tail) return;
  let e = event;
  if (typeof event === 'string')
    try {
      e = JSON.parse(event);
    } catch {
      e = { unparsed: event.length };
    }
  // A JSON-RPC event’s `method`, Codex’s and Kiro’s, names it (#1543). Only the line’s own: deeper, a tool’s argument
  // can be named `method` and hold what the agent wrote.
  const method = /** @type {any} */ (e)?.method;
  const shape = (depth = 0) => (typeof method === 'string' ? { ...shapeOf(e, depth), method: cutText(method, 60) } : shapeOf(e, depth));
  // Too long whole (a result’s usage, say), only its top-level fields, so the line still parses.
  let line = JSON.stringify(shape());
  if (line.length > RAW_LINE) line = JSON.stringify(shape(3));
  if (tail.push(cutText(line, RAW_LINE)) > RAW_TAIL) tail.shift();
}

/**
 * What one turn writes each raw line to, in `dir`, made if it isn’t there yet. The last few go in the turn’s
 * ctx.rawTail too, as shapes (keepShape), whether or not they’re recorded.
 * @param {any} ctx  the turn’s context @param {string|undefined} dir  POSTBOX_*_RECORD
 * @returns {(line: string) => void}
 */
export function recorderFor(ctx, dir) {
  if (dir) mkdirSync(dir, { recursive: true });
  const file = dir ? join(dir, `${Date.now()}-${ctx.persona.handle}.jsonl`) : null;
  return (line) => {
    if (file) appendFileSync(file, `${line}\n`);
    keepShape(ctx, line);
  };
}

/** The setup choices for a persona, with the defaults for personas from before they existed. */
export function setupOf(persona) {
  return {
    usesHostSetup: persona?.usesHostSetup !== false,
    canPublish: persona?.canPublish === true,
    // In Auto, a call the person asked for runs without a card (#296), unless the persona turns that off.
    allowRequested: persona?.allowRequested !== false,
    mcpOff: Array.isArray(persona?.mcpOff) ? persona.mcpOff.filter((n) => typeof n === 'string' && n && n !== POSTBOX_SERVER) : [],
  };
}
