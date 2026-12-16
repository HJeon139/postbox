// The Antigravity CLI backend (#143): each turn runs the agy you’re already signed in to, headless with stream-json
// output, and resumes the same conversation next turn. It brings Gemini models into Postbox. Postbox never sees a
// key or a token: the CLI uses your own sign-in (or GEMINI_API_KEY, if your settings say so).
//
//   agy --model <model> [--effort <effort>] [--conversation <id>] [--mode auto|accept-edits]
//       [--dangerously-skip-permissions] --disable-slash-commands --output-format stream-json [--add-dir <dir>]…
//       --print=<message>
//
// agy has no flag for an MCP server, a system prompt or a rule, and no setting for where its config lives
// (antigravity.google/docs/cli/reference). So each turn writes a workspace plugin into the agent’s folder:
//
//   <folder>/.agents/plugins/postbox/plugin.json        { "name": "postbox" }
//   <folder>/.agents/plugins/postbox/mcp_config.json    Postbox’s server, with this conversation’s MCP URL
//   <folder>/.agents/plugins/postbox/rules/AGENTS.md    the guide, and what Postbox can’t enforce here
//   <folder>/.agents/plugins/postbox/skills/            Postbox’s skills, unless they’re off (agent-plugin.mjs)
//
// and removes it when the turn ends. Checked with agy 1.4.5: the plugin’s server loads as `postbox_postbox` (plugin,
// then server), and the plugin’s rules reach the model. Two turns in one folder would overwrite each other’s
// plugin, so a turn waits for the one before it in the same folder (folder-queue.mjs’s FolderQueue); each agent starts in its own
// worktree, or its own folder beside the project, so agents don’t share one (agent-worktree.mjs, #1709, #1856). In a git repo the plugin folder
// goes in .git/info/exclude, so it never shows in git status.
//
// Headless, agy refuses every call it would ask about, Postbox’s own tools included (recorded: “user denied
// permission for mcp(postbox_postbox/show_block)”). So the first turn adds one allow rule, mcp(postbox_postbox/*),
// to your agy settings (~/.gemini/antigravity-cli/settings.json). Only Postbox’s plugin names that server, and it
// exists only while a turn runs.
//
// What carries over from the Claude Code backend, and what doesn’t (the adapter’s `capabilities`):
// - Resume: --conversation, which streams only the new turn. A conversation agy no longer has ends the run (since
//   1.5.20), or an older agy starts a new one, whose id Postbox sees in `init` and stops. Postbox starts over once.
// - Fork: none. A topic thread’s agent starts fresh, with the message the thread is about (#81).
// - Permissions (#370): a headless run can’t ask. With agy 1.4.7 or newer, ask, auto and acceptEdits run with
//   --dangerously-skip-permissions once Postbox’s PreToolUse hook is confirmed (agy-hook.mjs), and the hook decides
//   each call, asking you through a permission card. In auto it approves routine calls itself (agy-auto.mjs), since
//   agy’s own auto mode isn’t offered to every account (“--mode auto is not available for this account”, which
//   this computer’s agy logged on every run from 1.4.5 to 1.4.7), and a hook’s allow only hands a call on to agy’s
//   policy (antigravity.google/docs/hooks). Without the hook, a refused call shows as a denied step:
//   - ask: agy’s default; edits and commands outside its allow rules are refused.
//   - auto: --mode auto, agy’s own sandbox and safety check. What it would still ask about is refused. An account
//     without auto mode runs as ask: agy warns and continues in its default mode.
//   - acceptEdits: --mode accept-edits.
//   - bypass: --dangerously-skip-permissions, with the hook when something it can refuse is off, required when Web is.
// - Tools: in bypass with Web off, the hook refuses web tools, commands without Shell, and publishing tools unless
//   the persona can publish (agy-bypass.mjs). Nothing else can: agy reads deny rules only from your own settings,
//   which every agy session shares. The rules file says what’s off, and what Antigravity can’t enforce.
// - Setup (#57): always yours (isolation: false). agy reads its config from ~/.gemini and has no setting to move it;
//   with another HOME it isn’t signed in. Your rules, skills, plugins and MCP servers load, as in your terminal.
// - Effort: agy names it in some model ids (gemini-3.8-flash-high), takes --effort for others (gemini-3.8-flash:
//   low, medium, high), and refuses it for the rest (claude-sonnet-4-6). See agyEffort.
// Stop sends SIGINT, then SIGKILL if the CLI doesn’t exit. POSTBOX_AGY_RECORD=<folder> saves each turn’s raw stream.

import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { AGY_DEFAULT_MODEL, AGY_RETIRED_DEFAULTS, modelDefault } from '../../shared/agent-facts.mjs';
import { TOOL_DEFS } from '../../shared/mcp-tools.mjs';
import { cleanSaid } from '../../shared/text-parts.mjs';
import { HarnessEvents } from '../harness-events.mjs';
import { withQuota } from '../harness-failure.mjs';
import { firstSentence } from '../harness-tools.mjs';
import { HOOK_REFUSES, whoHolds } from '../remote/host/agy-bypass.mjs';
import { HOOK_SCRIPT } from '../remote/host/agy-hook.mjs';
import { agyHookCommand, agySupportsHooks, confirmAgyHook, probeAgyHook } from '../remote/host/agy-hook-check.mjs';
import { describeTool } from '../tool-labels.mjs';
import { besideNote, noWorktreeStep } from './agent-own-folder.mjs';
import { agentPlace, agentWorktree, turnFolders, worktreeNote } from './agent-worktree.mjs';
import { commitTurn } from './agent-worktree-commit.mjs';
import { agyArgs, agyBypassWebOff, agyHookWanted } from './agy-args.mjs';
import { AGY_CAPABILITIES } from './agy-capabilities.mjs';
import { agyModels, agyVersion, findAgy } from './agy-cli-probes.mjs';
import { AgyWindows } from './agy-context.mjs';
import { exitError, quotaIn, resetIn } from './agy-errors.mjs';
import { agyHookVars } from './agy-hook-env.mjs';
import { agyPlugin, agySkillFiles, excludeFile, excludePlugin, PLUGIN_DIR, removeAgyPlugin, writeAgyPlugin } from './agy-plugin.mjs';
import { hookPromptCard } from './agy-prompt-card.mjs';
import { agyStartError, HEADLESS_NOTE, HOOK_NOTE, LOOKING_NOTE, refusalFollowUp, refusalOf } from './agy-refusals.mjs';
import { deliverOnHost } from './agy-remote.mjs';
import { repeatsLastError } from './agy-repeated-error.mjs';
import { AGY_SERVER, ALLOW_POSTBOX, agySettingsFile, allowPostbox } from './agy-settings.mjs';
import { agySubagents } from './agy-subagents.mjs';
import { nameOf, stepId, toolOf } from './agy-tools.mjs';
import { agyContextPercent, agyWindowFor } from './context-usage.mjs';
import { agentFolder } from './folder.mjs';
import { FolderQueue } from './folder-queue.mjs';
import { FRESH_START_TEXT, formatMessage, turnGuide } from './guide.mjs';
import { noCompaction } from './no-compaction.mjs';
import { listProcesses, stopOnAbort, stopTurn } from './process-group.mjs';
import { recordOnceSpawned } from './prompt-sent.mjs';
import { DEFAULT_MODEL, EFFORT_LEVELS, effortOf, modelOf, recorderFor, setupOf, TOOL_WORDS, toolsOff } from './setup.mjs';
import { stderrTail } from './stderr-tail.mjs';
import { agyResult } from './work-calls.mjs';

export { agyModelIds as modelIds } from '../../shared/model-ids.mjs';
// exitError and resetIn moved to agy-errors.mjs, and findAgy, agyVersion and agyModels to agy-cli-probes.mjs; kept
// here for those that import them from this module.
export { AGY_CAPABILITIES, AGY_DEFAULT_MODEL, agyModels, agyVersion, exitError, findAgy, resetIn };

/**
 * The model to pass. A persona that names none gets Postbox’s default, Claude’s, which agy may not offer: then it
 * runs the model a new Antigravity agent starts on (modelDefault, #390). So does one still on a default Postbox
 * filled in before, once agy’s list no longer holds it (AGY_RETIRED_DEFAULTS, #1977). Any other model the persona
 * named is passed as it is, and agy says if it doesn’t know it.
 * @param {any} persona @param {string[]} [offered]  the models agy last listed
 */
export function agyModel(persona, offered = []) {
  const model = modelOf(persona);
  // A default Postbox once filled in, which agy’s list no longer holds, is Postbox’s to replace (#1977).
  const retired = AGY_RETIRED_DEFAULTS.includes(model) && offered.length > 0;
  if (offered.includes(model) || (model !== DEFAULT_MODEL && !retired)) return model;
  return modelDefault('antigravity-cli', { defaultModel: DEFAULT_MODEL, backends: { 'antigravity-cli': AGY_CAPABILITIES } }, offered);
}

/** The effort levels agy takes with a base Gemini model (recorded: “gemini-3.8-flash has no "xhigh" effort”). */
export const AGY_EFFORTS = ['low', 'medium', 'high'];

/**
 * The --effort to pass, or null for none. Checked with agy 1.4.5:
 * - An id that names its effort runs at it, and refuses a different one (“--model gemini-3.8-flash-high conflicts
 *   with --effort=max”), so none is passed.
 * - A base Gemini model (gemini-3.8-flash) takes low, medium or high; above high runs at high.
 * - Other models refuse the flag (“--effort is not supported for model "claude-sonnet-4-6"”).
 */
export function agyEffort(model, effort) {
  if (named(model) || !/^gemini-/.test(String(model))) return null;
  const level = EFFORT_LEVELS.includes(effort) ? effort : 'medium';
  return AGY_EFFORTS.includes(level) ? level : 'high';
}
/** The effort a model id names (“gemini-3.8-flash-low” → low), or null. */
const named = (model) => /-(low|medium|high)$/.exec(String(model))?.[1] ?? null;
/** The effort a turn ran at, for the model chip: the one passed, or the one the id names. */
export const effortRun = (model, passed) => passed ?? named(model);

export { agyArgs, modeArgs } from './agy-args.mjs';
export { agyHookVars } from './agy-hook-env.mjs';
export { AGY_SERVER, ALLOW_POSTBOX, allowPostbox };

/**
 * Where agy keeps each Postbox tool’s input schema, which the model reads before a call (recorded: read_file of
 * <dir>/show_block.json). In the Gemini room UAT, an agent that wasn’t told ran `ls` on the folder to find the
 * tools, which was refused and ended its turn with no reply. So it’s told the names and the paths.
 * @param {string} dir  agy’s schema folder for Postbox’s server
 */
export const toolsNote = (dir) =>
  `## Postbox’s tools in Antigravity\n\nAntigravity names Postbox’s MCP server ${AGY_SERVER}. Its tools: ${TOOL_DEFS.map((t) => t.name).join(', ')}. Before you first call one, read its input schema with read_file at ${join(dir, '<tool>.json')}, such as ${join(dir, 'show_block.json')}. Don’t run a command to list them.`;

/**
 * The plugin’s rules file: the guide, the note on refusals, and what the persona turned off that agy can’t (in
 * TOOL_WORDS, the words the agent can act on).
 * Pure, so the tests can check it.
 * What it says about approval follows how agy runs: with the PreToolUse hook, calls ask through a card (HOOK_NOTE); in Run
 * everything, nothing is asked; without the hook (agy before 1.4.7), headless agy refuses them (HEADLESS_NOTE).
 * @param {{ persona: any, guide: string, schemas?: string|null, hooked?: boolean, place?: string }} turn  schemas: agy’s
 *   schema folder for Postbox’s server; hooked: the PreToolUse hook runs this turn; place: where it works (worktreeNote, besideNote)
 */
export function agyRules({ persona, guide, schemas = null, hooked = false, place = '' }) {
  const ids = toolsOff(persona, TOOL_WORDS);
  const offIds = setupOf(persona).canPublish ? ids : [...ids, 'publish'];
  const words = (/** @type {string} */ id) => (id === 'publish' ? 'publishing or posting anything outside Postbox' : TOOL_WORDS[id]);
  const off = offIds.map((id) => (id === 'publish' ? words(id) : `${words(id)} (${id})`));
  // Run everything’s hook refuses some limits (agy-bypass.mjs); nothing enforces the rest.
  const refused = hooked && persona?.permissionMode === 'bypass' ? offIds.filter((id) => HOOK_REFUSES.includes(id)) : [];
  // A tool id can be turned on from a card the agent asks for (#104); publishing is the persona’s own setting.
  const ask = ids.length
    ? ` If a task needs ${ids.length === 1 ? 'it' : 'one of the tools'}, say it’s turned off in Postbox, and ask the person to turn it on with ask_for_tool { tool: "${ids[0]}", why }.`
    : '';
  const limits = off.length
    ? `## What you don’t do here\n\nThe person turned these off for you in Postbox: ${off.join('; ')}.${whoHolds(refused.map(words), refused.length < off.length)}${ask}`
    : '';
  const bypass = persona?.permissionMode === 'bypass';
  const approval = bypass ? '' : hooked ? HOOK_NOTE : `${HEADLESS_NOTE}\n\n${LOOKING_NOTE}`;
  // Where it works comes last: its folder’s path has no length limit, and what comes before it mustn’t be pushed out.
  return `${[guide, schemas ? toolsNote(schemas) : '', approval, limits, place].filter(Boolean).join('\n\n')}\n`;
}

export { agyPlugin, excludeFile, excludePlugin, PLUGIN_DIR, refusalFollowUp, stepId };

// A conversation agy no longer has: since 1.5.20 it says so and exits before any init (recorded:
// tests/agy-conversation-gone.test.mjs), where it used to start a new one under another id.
const CONVERSATION_GONE = /^conversation "[^"]*" not found$/;

// How agy refuses a call it would ask about, headless (recorded): the step ends in ERROR with “permission check
// failed for …: user denied permission …”, and the result lists it in denied_actions. The turn still succeeds.
export const REFUSED = /permission check failed|user denied permission/;
// agy words a refusal as the person’s answer, but nobody was asked: the step says what happened instead.
// A refusal agy doesn’t mark on its step (recorded: with --mode auto unavailable for the account, the command’s
// step ended DONE with no output, and only the result’s denied_actions said it was refused). Each one, by its
// display_name (RunCommand is run_command), is the last step of that tool that ended done with no output.
const deniedAfter = (/** @type {unknown} */ actions, /** @type {any} */ st, /** @type {any} */ ctx, /** @type {(e: any) => void} */ emit) => {
  for (const a of Array.isArray(actions) ? actions : []) {
    const name = String(a?.display_name ?? '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase();
    const t = [...st.tools.values()].reverse().find((x) => x.name === name && x.state === 'done' && !x.output);
    if (!t) continue;
    t.state = 'denied';
    if (t === [...st.tools.values()].at(-1) && !st.textSinceTool) st.refusedLast = t.label;
    emit({ kind: 'tool_result', id: t.id, isError: true, refused: refusalOf(ctx.persona?.permissionMode), ms: t.ms });
  }
};

/**
 * Why agy refused a call that ended in ERROR, or '' when it wasn’t a refusal: headless, it can’t ask (refusalOf); a
 * PreToolUse hook denied it; or it refused one of Postbox’s own tools, whose allow rule in your settings is missing.
 * @param {string} why @param {boolean} refused @param {boolean} quiet @param {string|undefined} mode
 */
function refusalReason(why, refused, quiet, mode) {
  if (refused && quiet) return `Antigravity refused Postbox’s own tool. Add "${ALLOW_POSTBOX}" to permissions.allow in your agy settings.`;
  if (refused) return refusalOf(mode);
  const hookWhy = /^.*denied by (?:pre-tool|PreToolUse) hook:\s*(.*)$/is.exec(why)?.[1];
  return hookWhy === undefined ? '' : firstSentence(hookWhy || why, 300);
}

/** What the mapper keeps of a turn as its stream goes by. */
const startState = (/** @type {number|null} */ contextWindow, /** @type {boolean} */ wrote) => ({
  sessionId: /** @type {string|null} */ (null),
  model: /** @type {string|null} */ (null),
  contextWindow,
  finished: /** @type {any} */ (null),
  error: /** @type {string|null} */ (null),
  quota: /** @type {{ until: number | null }|null} */ (null),
  missingSession: false,
  wrote,
  // The refused call the turn ended on, with nothing said after it: agy ends a turn at a refusal.
  refusedLast: /** @type {string|null} */ (null),
  textSinceTool: false,
  // Whether a model call failed, and whether the turn went on after the last one (agy retries a failed call).
  retried: false,
  // Whether the model got anywhere this turn (a tool step or a reply), and whether the last thing was a failed call.
  went: false,
  stuck: false,
  writing: false,
  stepUsage: false, // a step reported its context, so the result’s turn total isn’t it
  tools: new Map(), // each step’s call, for refusals agy reports later (deniedAfter)
});

/**
 * Turns agy’s stream-json output into Postbox’s turn context. Every line is { event, … }: init (the conversation,
 * the model and the tools), then step_update for each step (user_input, system_message, agent_response with its
 * text_delta, tool with its state: ACTIVE, DONE or ERROR), then result. Pure apart from the ctx calls, so recorded
 * streams can test it.
 * @param {any} ctx @param {{ now?: () => number, effort?: string|null, resumed?: string|null, wrote?: boolean, windowOf?: (model: string) => number|null, io?: { brain?: string | null, everyMs?: number } }} [opts]
 *   resumed: the conversation the turn asked for, if any; wrote: the reply already has text (a follow-up run);
 *   windowOf: a model’s context window, if known (agy-context.mjs, #2041)
 */
export function createAgyMapper(ctx, { now = Date.now, effort = null, resumed = null, wrote = false, windowOf = agyWindowFor, io = {} } = {}) {
  const emit = new HarnessEvents(ctx, { now, wrote }).event;
  const st = startState(windowOf(ctx?.persona?.model), wrote);
  const context = (/** @type {any} */ usage) => {
    const pct = usage ? agyContextPercent(usage, st.contextWindow) : null;
    if (pct !== null) emit({ kind: 'context', percent: pct });
    else if (!st.contextWindow) emit({ kind: 'context', percent: null });
  };
  if (!st.contextWindow) emit({ kind: 'context', percent: null });
  const subagents = agySubagents(emit, { windowOf, ...io });
  const key = (/** @type {any} */ s) => `${s.conversation_id ?? ''}:${s.step_index}`;
  const startTool = (/** @type {any} */ s) => {
    const tool = toolOf(s);
    const name = nameOf(tool);
    const t = {
      id: stepId(s),
      name: String(s.tool_name ?? s.tool_info?.name ?? ''),
      label: describeTool(name, tool.input),
      quiet: tool.quiet,
      done: false,
      state: '',
      output: false,
      ms: 0,
    };
    st.tools.set(key(s), t);
    // agy reading its own files to load a tool’s schema isn’t the agent’s work (agy-tools.mjs).
    emit({
      kind: 'tool_call',
      id: t.id,
      name,
      input: tool.input,
      raw: { name: t.name, args: s.tool_info?.parameters ?? {} },
      final: true,
      ...(name === 'ToolSearch' ? { work: false } : {}),
    });
    Object.assign(st, { refusedLast: null, textSinceTool: false, writing: false });
    return t;
  };
  const endTool = (/** @type {any} */ s) => {
    const t = st.tools.get(key(s)) ?? startTool(s);
    if (t.done) return;
    t.done = true;
    const failed = s.state === 'ERROR';
    const why = failed ? String(s.tool_info?.error?.message ?? '') : '';
    const refused = failed && REFUSED.test(why);
    const reason = failed ? refusalReason(why, refused, t.quiet, ctx.persona?.permissionMode) : '';
    t.ms = typeof s.duration_seconds === 'number' ? Math.round(s.duration_seconds * 1000) : 0;
    t.state = reason ? 'denied' : 'done';
    if (failed && !reason) t.state = 'failed';
    t.output = s.tool_info?.output !== undefined;
    const r = agyResult(t.id, s, failed);
    const text = failed ? why || 'It failed without saying why.' : r.text;
    emit({
      kind: 'tool_result',
      id: t.id,
      isError: failed || r.isError,
      text,
      result: r.result ?? null,
      ...(t.ms ? { ms: t.ms } : {}),
      ...(reason ? { refused: reason } : {}),
    });
    if (refused) st.refusedLast = t.label;
  };
  const step = (/** @type {any} */ s) => {
    if (s?.step_type === 'tool' || s?.step_type === 'agent_response') Object.assign(st, { went: true, stuck: false });
    if (s?.usage) {
      st.stepUsage = true;
      context(s.usage);
    }
    switch (s?.step_type) {
      case 'agent_response': {
        const text = typeof s.text_delta === 'string' ? s.text_delta : '';
        if (!text) {
          if (s.state === 'ACTIVE' && !st.writing) emit({ kind: 'status', state: 'think', step: 'Thinking' });
          return;
        }
        Object.assign(st, { wrote: true, refusedLast: null, textSinceTool: true, writing: true });
        return emit({ kind: 'text', text });
      }
      case 'subagent':
        return subagents.step(s);
      case 'tool':
        if (s.state === 'DONE' || s.state === 'ERROR') endTool(s);
        else if (!st.tools.has(key(s))) startTool(s);
        return;
      // A model call that failed, which agy retries; the step says nothing more (recorded in the Gemini room UAT:
      // its log had “INTERNAL (code 500)” for each one). Without this the ring said Thinking for minutes.
      case 'error_message':
        Object.assign(st, { retried: true, stuck: true, writing: false });
        return emit({ kind: 'status', state: 'think', step: 'The model returned an error; Antigravity is retrying' });
      default:
    }
  };

  return {
    /** Stops reading what its subagents do, once agy has exited. */
    close: subagents.close,
    get sessionId() {
      return st.sessionId;
    },
    get model() {
      return st.model;
    },
    get finished() {
      return st.finished;
    },
    get error() {
      return st.error;
    },
    /** The quota the turn ran out of, with when it resets, or null (#396). */
    get quota() {
      return st.quota;
    },
    /** The label of the refused call the turn ended on, with nothing said after it; else null. */
    get endedOnRefusal() {
      return st.refusedLast;
    },
    /** Whether the reply has text. */
    get wrote() {
      return st.wrote;
    },
    /** The turn asked for a conversation agy no longer has, and agy started a new one. */
    get missingSession() {
      return st.missingSession;
    },
    push(e) {
      // Once the conversation is known to be the wrong one, the rest of the run is ignored: it’s stopped.
      if (st.missingSession) return;
      switch (e?.event) {
        case 'init': {
          const id = typeof e.conversation_id === 'string' && e.conversation_id ? e.conversation_id : null;
          if (resumed && id && id !== resumed) {
            st.missingSession = true;
            return;
          }
          st.sessionId = id;
          const model = typeof e.init?.model === 'string' && e.init.model ? e.init.model : null;
          if (model) {
            st.model = model;
            st.contextWindow = windowOf(model);
            if (!st.contextWindow) emit({ kind: 'context', percent: null });
            const ran = effortRun(model, effort);
            ctx.reported?.({ model, ...(ran ? { effort: ran } : {}) });
          }
          emit({ kind: 'status', state: 'think', step: 'Thinking' });
          return;
        }
        case 'step_update':
          step(e.step_update);
          return;
        case 'result': {
          const r = e.result ?? {};
          subagents.close();
          if (resumed && !st.sessionId && CONVERSATION_GONE.test(String(r.error ?? ''))) {
            st.missingSession = true;
            return;
          }
          st.finished = r;
          deniedAfter(r.denied_actions, st, ctx, emit);
          // The result’s usage is the whole turn’s total: the context only when no step reported its own.
          if (r.usage && !st.stepUsage) context(r.usage);
          emit({ kind: 'turn_end', isError: r.status !== 'SUCCESS' && !(st.went && !st.stuck) });
          const error = r.status === 'SUCCESS' ? null : String(r.error || r.status || 'no reason given');
          // agy can end each later turn of a conversation with the last one’s error again (#335).
          // Only an error agy gave words to: a bare status such as ERROR says nothing that could repeat.
          const repeated = repeatsLastError(ctx, st.sessionId ?? resumed, r.status === 'SUCCESS' || !r.error ? null : String(r.error));
          if (error === null) return;
          const why = cleanSaid(error, 400);
          // agy’s ERROR doesn’t say how the turn ended. Recorded in the Gemini room UAT: ERROR after a model call it
          // retried and went on from, once with the review written in full and once ending at a refused command;
          // and ERROR (“API error (attempt 2)”) on a turn with no failed call in its stream, which a refused read
          // ended. Failing those would blame the wrong thing and offer a Retry that does it all again. So the stream
          // decides: the turn fails if the model got nowhere, or if the last thing in it was a failed call (the
          // retries ran out). Otherwise the error is a step, and the turn stands; a refusal shows as its own step.
          if (st.went && !st.stuck) {
            // An earlier turn’s error, repeated, with no failed call in this turn’s own stream: not this turn’s.
            if (!st.retried && repeated) return;
            ctx.activity(
              st.retried
                ? { id: 'agy-retried', label: 'Antigravity retried after a model error', state: 'done', detail: why }
                : { id: 'agy-error', label: 'Antigravity reported an error as the turn ended', state: 'failed', detail: why },
            );
            return;
          }
          st.error = `Antigravity couldn’t run the turn: ${why}`;
          // Out of quota on its model (#396): agy says so in its status, and counts down to the reset in its error.
          if (r.status === 'RESOURCE_EXHAUSTED') st.quota = { until: resetIn(r.error, now()) };
          return;
        }
        default:
      }
    },
  };
}

export class AntigravityCliAdapter {
  name = 'antigravity-cli';
  /** /compact has nothing to run here, so it’s refused before it’s posted (#1812). */
  refuses = noCompaction('Antigravity');

  /**
   * @param {{ bin?: string, workRoot: string, models?: string[], version?: string|null, hookScript?: string, hookProbe?: typeof probeAgyHook, settingsFile?: string,
   *           spawnImpl?: typeof spawn, env?: NodeJS.ProcessEnv, kill?: typeof process.kill, listProcesses?: typeof listProcesses,
   *           usage?: ReturnType<typeof import('./agy-usage.mjs').usageProbe> | null, git?: import('./agent-worktree.mjs').Git }} opts
   *   models: a list to offer before agy is asked (server/model-lists.mjs); settingsFile: your agy settings; usage: how
   *   it asks agy for its quota, for the composer’s line (#1466), which server/backends.mjs passes; git: how it runs git to
   *   make an agent’s worktree (agent-worktree.mjs)
   */
  constructor({
    bin = findAgy(),
    workRoot,
    models = [],
    version = null,
    hookScript = HOOK_SCRIPT,
    hookProbe = probeAgyHook,
    settingsFile = agySettingsFile(),
    spawnImpl = spawn,
    env = process.env,
    kill = process.kill,
    listProcesses: list = listProcesses,
    usage = null,
    git,
  }) {
    this.usage = usage;
    this.kill = kill;
    this.list = list;
    this.capabilities = { ...AGY_CAPABILITIES, ...(models.length ? { models } : {}) };
    this.version = version;
    this.hookScript = hookScript;
    this.hookProbe = hookProbe;
    this.bin = bin;
    this.workRoot = workRoot;
    this.settingsFile = settingsFile;
    this.spawn = spawnImpl;
    this.env = env;
    this.folders = new FolderQueue();
    this.windows = new AgyWindows({ bin, env, spawnImpl, kill });
    this.git = git;
    /** @type {Promise<string>|null} */
    this.allowed = null;
    /** @type {Set<string>} */
    this.excluded = new Set();
  }

  /** The models its harness offers, for the model field (server/model-lists.mjs). Empty if it can’t list. */
  listModels(listed = () => agyModels(this.bin, { spawnImpl: this.spawn })) {
    return listed();
  }

  /** The card for a prompt from its hook, made from the stream’s call, or null when they disagree (agy-prompt-card.mjs, #907). */
  promptCard(call, args) {
    return hookPromptCard(call?.raw, args);
  }

  /** The folder the agent works in: its own worktree of the project’s repository, else the project’s or its own (agent-worktree.mjs, #1709, #1856). */
  folderFor(persona, project) {
    // One on a host works there, so it has no worktree here: your `!` commands run in the project’s folder, as for the rest.
    if (persona?.remote?.hostId) return agentFolder(persona, project, this.workRoot);
    return agentWorktree(persona, project, this.workRoot, { git: this.git });
  }

  async deliver(session, message, ctx) {
    if (ctx.remote) return deliverOnHost(this, session, message, ctx, agyRules);
    const persona = ctx.persona;
    const at = await agentPlace(persona, ctx.project, this.workRoot, { git: this.git });
    const cwd = at.folder;
    noWorktreeStep(ctx, persona, ctx.project, at.why); // in the room, not only the server log (#1856)
    // Once a run, on the first turn rather than at startup, so your settings change only when you use this backend.
    this.allowed ??= allowPostbox(this.settingsFile).catch((e) => {
      console.error(`Postbox couldn’t add its allow rule to ${this.settingsFile}: ${e.message}`);
      return 'unreadable';
    });
    if ((await this.allowed) === 'unreadable')
      console.error(
        `Postbox couldn’t read ${this.settingsFile}, so Antigravity will refuse Postbox’s tools. Add "${ALLOW_POSTBOX}" to permissions.allow there.`,
      );
    // agyRules carries tool guidance, and its 12,000-character rules file has no room for #131’s sections.
    const { guide, message: turnMessage } = turnGuide(message, { ...ctx, persona, brief: session?.brief, toolRules: null, setup: false });
    const prompt = formatMessage(turnMessage, ctx.pathOf);
    const useHook = agySupportsHooks(this.version) && agyHookWanted(persona);
    const place = worktreeNote(cwd, persona, ctx.project, this.workRoot) || besideNote(cwd, ctx.project, this.workRoot, at.why);
    // Not without the hook, where agy refuses the reads it promises and has no room; Run everything refuses nothing.
    const rulesWith = (hooked) =>
      agyRules({
        persona,
        guide,
        place: hooked || persona?.permissionMode === 'bypass' ? place : '',
        schemas: join(dirname(this.settingsFile), 'mcp', AGY_SERVER),
        hooked,
      });
    const rules = rulesWith(useHook);
    const { addDirs, reads } = turnFolders(cwd, ctx, this.workRoot);
    const asked = this.usage?.start(this.version, ctx.signal) ?? null;
    if (this.folders.busy(cwd)) ctx.status({ currentStep: 'Waiting for another Antigravity turn in this folder' });
    // Its quota is reported once the run is over, while the turn can still record it: after a failed turn too, which
    // may be the one that ran out.
    const ran = this.folders.run(cwd, async () => {
      if (ctx.signal.aborted) return;
      const plugin = join(cwd, PLUGIN_DIR);
      if (!this.excluded.has(cwd)) {
        this.excluded.add(cwd);
        await excludePlugin(cwd).catch(() => false);
      }
      const hookCommand = useHook ? agyHookCommand(this.hookScript) : null;
      const written = await writeAgyPlugin(plugin, agyPlugin({ mcpUrl: ctx.mcpUrl, rules, hookCommand, skills: await agySkillFiles(persona) }), this.workRoot);
      // The agent can change the plugin during a run, so the hook is checked again before each (PR #1515’s review).
      const confirmed = async () =>
        Boolean(useHook && (await confirmAgyHook({ version: this.version, pluginDir: plugin, script: this.hookScript, probe: this.hookProbe })));
      const hookConfirmed = await confirmed();
      // A hook that didn’t check out isn’t passed, so agy refuses what it would ask about: the rules say so, not “a card”.
      const unhooked = written && useHook && !hookConfirmed && !agyBypassWebOff(persona);
      if (unhooked) await writeFile(join(plugin, 'rules', 'AGENTS.md'), rulesWith(false));
      // In Run everything agy would still run it, without what it decides by, and it would ask about every call.
      if (unhooked && persona?.permissionMode === 'bypass') await rm(join(plugin, 'hooks.json'), { force: true });
      const rulesRead = unhooked ? rulesWith(false) : rules; // the rules file as agy reads it, recorded with each run’s prompt
      // What every run of this turn shares: where agy runs, and the rules file it reads, recorded with each run’s prompt.
      const each = { ctx, cwd, addDirs, reads, guide: rulesRead };
      let model = /** @type {string|null} */ (null); // the model agy reported, whose window is looked up once the plugin is gone
      try {
        let done = await this.run({ ...each, prompt, sessionId: ctx.state.agySessionId ?? null, hookConfirmed });
        // A conversation agy no longer has (its history was cleared, or the agent’s folder changed) starts over, once.
        if (done.missingSession && !ctx.signal.aborted) {
          ctx.saveState({ agySessionId: null });
          ctx.state.agySessionId = null;
          const note = `[Postbox] ${FRESH_START_TEXT}\n\n`;
          done = await this.run({ ...each, prompt: note + prompt, sessionId: null, hookConfirmed: await confirmed() });
        }
        model = done.model ?? null;
        // agy ends a turn at a refused call, before the agent says anything (the Gemini room UAT’s tester rated that
        // high: the person saw a refused step and silence). So the conversation goes on once, for the agent to say
        // what was refused and carry on. A refusal in that run isn’t followed up again.
        if (done.endedOnRefusal && !ctx.signal.aborted && ctx.state.agySessionId) {
          ctx.status({ state: 'think', currentStep: 'Telling you about the refused call' });
          const followUp = refusalFollowUp(done.endedOnRefusal);
          await this.run({ ...each, prompt: followUp, sessionId: ctx.state.agySessionId, wrote: done.wrote, hookConfirmed: await confirmed() });
        }
      } finally {
        if (written) await removeAgyPlugin(plugin, this.workRoot);
        // What the turn left, in its own worktree (#1709). A temporary agent’s is committed as it leaves (child-worktree.mjs).
        if (!persona.child) await commitTurn(cwd, persona, ctx.project, this.workRoot);
      }
      // Off the turn, without Postbox’s plugin: the turn doesn’t wait for it, and the next of this model reads it (#2041).
      if (!ctx.signal.aborted) this.windows.learn({ version: this.version, cwd, sessionId: ctx.state.agySessionId, model });
    });
    await (this.usage ? this.usage.reportAfter(ctx, asked, ran) : ran);
  }

  /**
   * @param {{ ctx: any, cwd: string, addDirs: string[], reads?: string[], prompt: string, guide?: string, sessionId: string|null, wrote?: boolean, hookConfirmed?: boolean,
   *   host?: { spawn: any, windowOf: (model: string) => number|null, send: (child: any, prompt: string) => void } | null }} turn  host: a turn on a host (agy-remote.mjs)
   * @returns {Promise<{ missingSession?: boolean, endedOnRefusal?: string|null, wrote?: boolean, model?: string|null }>}
   */
  async run({ ctx, cwd, addDirs, reads = ctx.readFiles ?? [], prompt, guide, sessionId, wrote = false, hookConfirmed = false, host = null }) {
    if (!host) await this.windows.settled(sessionId); // agy can’t open a session its context lookup still reads (#2041)
    if (ctx.signal.aborted) return {};
    const persona = ctx.persona;
    const model = agyModel(persona, this.capabilities.models);
    const effort = agyEffort(model, effortOf(persona));
    const args = agyArgs({ persona, model, effort, sessionId, prompt, addDirs, hookConfirmed, stdin: Boolean(host) });
    const windowOf = host?.windowOf ?? ((/** @type {string} */ m) => this.windows.of(this.version, m));
    const mapper = createAgyMapper(ctx, { effort, resumed: sessionId, wrote, windowOf, io: host ? { brain: null } : {} });
    const hookVars = agyHookVars({ mcpUrl: ctx.mcpUrl, persona, cwd, addDirs, reads });
    const env = hookConfirmed ? { ...this.env, ...hookVars } : this.env;
    return new Promise((resolve, reject) => {
      let child;
      try {
        // Its own process group, so Stop reaches everything it started (#126).
        child = (host?.spawn ?? this.spawn)(this.bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      } catch (e) {
        reject(agyStartError(e, prompt, this.bin));
        return;
      }
      if (host) host.send(child, prompt);
      else recordOnceSpawned(ctx, child, { guide, text: prompt });
      const c = child;
      const exited = new Promise((r) => {
        c.once('exit', r);
        c.once('close', r);
        c.once('error', r);
      });
      // SIGINT to the group, then SIGKILL after the grace period (process-group.mjs), as for the other CLIs.
      const stop = stopOnAbort(ctx.signal, () => stopTurn(c, { exited, kill: this.kill, list: this.list, unkilled: ctx.unkilled }));
      child.on('error', (e) => reject(agyStartError(e, prompt, this.bin)));
      const stderr = stderrTail(child);
      const record = recorderFor(ctx, this.env.POSTBOX_AGY_RECORD);
      createInterface({ input: child.stdout }).on('line', (line) => {
        if (!line.trim()) return;
        record(line);
        let e;
        try {
          e = JSON.parse(line);
        } catch {
          return; // not every line has to be JSON
        }
        try {
          mapper.push(e);
        } catch (err) {
          console.error(`Postbox couldn’t read an Antigravity CLI event: ${err.message}`);
        }
        // agy started a new conversation in place of the one asked for: stop it, and start over with a note.
        if (mapper.missingSession) return stop.now();
        // Saved as soon as it’s known, so a turn you stop still resumes next time.
        if (mapper.sessionId && mapper.sessionId !== ctx.state.agySessionId) {
          ctx.state.agySessionId = mapper.sessionId;
          ctx.saveState({ agySessionId: mapper.sessionId });
        }
      });
      const finish = (code) => {
        stop.off();
        mapper.close();
        if (mapper.missingSession) return resolve({ missingSession: true });
        if (mapper.model) ctx.saveState({ model: mapper.model });
        if (ctx.signal.aborted) return resolve({});
        if (mapper.error) return reject(withQuota(new Error(mapper.error), mapper.quota ?? quotaIn(stderr(), Date.now())));
        if (code !== 0 || !mapper.finished) return reject(new Error(exitError(code, stderr())));
        resolve({ endedOnRefusal: mapper.endedOnRefusal, wrote: mapper.wrote, model: mapper.model });
      };
      // A stopped turn ends once agy's whole group has exited, so the next turn can’t resume beside it (#126).
      child.on('close', (code) => stop.settle(() => finish(code)));
    });
  }
}
