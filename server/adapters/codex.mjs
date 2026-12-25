// OpenAI Codex app-server backend. Each Postbox session owns a persistent app-server thread; the local
// `codex` installation supplies sign-in, configuration, sandboxing and the model catalog.

import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { agentEnv } from '../../shared/agent-env.mjs';
import { isSubagentTurn } from '../../shared/codex-turns.mjs';
import { cleanSaid, cleanTail } from '../../shared/text-parts.mjs';
import { refuseCodexTurn } from '../child-codex-trust.mjs';
import { LOCK as DATA_FOLDER_LOCK } from '../home.mjs';
import { codexApproval } from './codex-approval.mjs';
import { codexStartMessage, codexTurnMapper } from './codex-browser-guide.mjs';
import { codexInput } from './codex-input.mjs';
import { lateCommands } from './codex-late.mjs';
import { codexEffortOf, codexError, errorText } from './codex-mapper.mjs';
import { codexMcpApprovalConfig, postboxMcpApprovalArgs } from './codex-mcp-policy.mjs';
import { CODEX_MEMORY_OFF } from './codex-memory.mjs';
import { codexModels, findCodex } from './codex-models.mjs';
import { CODEX_TOOL_RULES, codexContextWindowArgs, codexWebSearchArgs, networkOn } from './codex-network.mjs';
import { attachmentPaths, CODEX_CAPABILITIES, createCodexHost, interruptReached, pickUp, remoteEnd, spawnRemoteCodex, stopApp } from './codex-remote.mjs';
import { codexOpenConfig, codexRefusal, codexSaid, failOnCutAnswer, openCodexThread, SAID_MAX } from './codex-thread.mjs';
import { exitHow, withSignal } from './exit-how.mjs';
import { agentFolder } from './folder.mjs';
import { formatMessage, turnGuide } from './guide.mjs';
import { COMPACT } from './no-compaction.mjs';
import { listProcesses } from './process-group.mjs';
import { AUTO_MODEL, POSTBOX_SERVER, recorderFor } from './setup.mjs';
import { stderrTail } from './stderr-tail.mjs';
import { inCheckoutData } from './steering.mjs';
import { ADVISOR_MS } from './try-run.mjs';

export { createCodexMapper } from './codex-mapper.mjs';
export { codexModels, codexVersion, findCodex } from './codex-models.mjs';
export { CODEX_CAPABILITIES, codexRemoteConfigArgs, createCodexRebuild } from './codex-remote.mjs';
export { codexApproval };

/**
 * Says something to the turn that runs (#2413, server/busy-nudge.mjs). One that has ended meanwhile refuses it, which is fine.
 * @param {(method: string, params: any) => Promise<any>} request @param {any} ctx @param {string | null} turnId @param {string} text
 */
const steer = (request, ctx, turnId, text) =>
  void request('turn/steer', { threadId: ctx.state.codexThreadId, expectedTurnId: turnId, input: [{ type: 'text', text }] }).catch(() => {});

/** A line of the app-server’s, or null when it isn’t JSON. @param {string} line */
function parsed(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** A local folder’s real path, or the folder as given if it can’t be resolved: Codex refuses a writable root with a symlink in its path. */
const realFolder = (dir) => realpath(dir).catch(() => dir);

/**
 * The sandbox and approvals for a turn. In Auto, Codex’s own reviewer (approvalsReviewer auto_review) approves or
 * denies what the sandbox stops, as Claude Code’s classifier does, instead of asking the person; Codex keeps a reviewer
 * for later turns, so every other mode names the person. In Auto, a persona that may fetch the web has network access
 * in its sandbox, so a networked command isn’t stopped there (#324, the person’s decision of 25 October 2026).
 */
export function codexPermissions(persona, cwd) {
  const mode = persona?.permissionMode ?? 'auto';
  return {
    sandboxPolicy: sandboxOf(persona, mode, cwd),
    approvalPolicy: mode === 'bypass' ? 'never' : 'on-request',
    approvalsReviewer: mode === 'auto' ? 'auto_review' : 'user',
  };
}

/** A mode’s sandbox. @param {any} persona @param {string} mode @param {string} [cwd] */
function sandboxOf(persona, mode, cwd) {
  if (mode === 'bypass') return { type: 'dangerFullAccess' };
  if (mode === 'ask') return { type: 'readOnly' };
  return { type: 'workspaceWrite', ...(cwd ? { writableRoots: [cwd] } : {}), networkAccess: networkOn(persona) };
}

/**
 * The model to name in thread/start and turn/start, or null to name none, so Codex uses its own default: null for no
 * model, the mock, AUTO_MODEL and any Claude model. Codex runs none of Claude’s, and named, one fails the turn: Claude’s
 * default, say, on a persona made while Postbox had no Codex list, or one moved here from Claude Code.
 */
export const codexModelOf = (persona) => {
  const model = persona?.model ? String(persona.model) : '';
  return !model || model === 'mock' || model === AUTO_MODEL || model.startsWith('claude-') ? null : model;
};

export function codexConfigArgs(mcpUrl) {
  // Codex's -c overrides are TOML expressions. JSON string quoting is valid TOML basic-string quoting. Codex cuts an MCP
  // tool call at 60 seconds unless tool_timeout_sec says otherwise (codex-remote.mjs), and ask_advisor waits up to
  // ADVISOR_MS for its answer: Postbox’s own limit should end it, with a reason, not Codex’s.
  return [
    '-c',
    `mcp_servers.${POSTBOX_SERVER}.url=${JSON.stringify(mcpUrl)}`,
    '-c',
    `mcp_servers.${POSTBOX_SERVER}.enabled=true`,
    '-c',
    `mcp_servers.${POSTBOX_SERVER}.required=true`,
    '-c',
    `mcp_servers.${POSTBOX_SERVER}.tool_timeout_sec=${ADVISOR_MS / 1000 + 60}`,
    ...postboxMcpApprovalArgs(),
    ...CODEX_MEMORY_OFF,
  ];
}

/**
 * The local app-server’s arguments for a turn: Postbox’s server and its approvals, where its walk for AGENTS.md
 * stops (codexSteeringArgs), and the persona’s web search.
 * @param {any} ctx @param {string} cwd  the turn’s working folder @param {string} workRoot  the data folder’s workspaces
 */
function appServerArgs(ctx, cwd, workRoot) {
  return [
    'app-server',
    '--listen',
    'stdio://',
    ...codexConfigArgs(ctx.mcpUrl),
    ...codexSteeringArgs(cwd, dirname(workRoot)),
    ...codexWebSearchArgs(ctx.persona),
    ...codexContextWindowArgs(ctx.persona),
  ];
}

/**
 * Where an agent in Postbox’s data folder inside a clone stops Codex’s walk for AGENTS.md (#319): at the data folder,
 * by `postbox.lock`, which Postbox keeps there, as well as at a `.git`. Codex loads AGENTS.md from the nearest folder
 * holding a root marker down to its working folder (`project_root_markers`, `.git` by default), so it loaded the
 * checkout’s own, the rules for developing Postbox; now it loads the data folder’s and the agent’s own only, as
 * Claude Code’s claudeMdExcludes does (steering.mjs). A project whose folder is the checkout, or a data folder in no
 * repository, is left as it is. Measured with Codex 0.167.0’s thread/start instructionSources, with no model turn.
 * @param {string} folder  the agent’s working folder @param {string} dataDir  Postbox’s data folder
 * @returns {string[]}
 */
export function codexSteeringArgs(folder, dataDir) {
  return inCheckoutData(folder, dataDir) ? ['-c', `project_root_markers=${JSON.stringify(['.git', DATA_FOLDER_LOCK])}`] : [];
}

/** The Codex thread a turn continues: a fork’s source, else the session’s own, or none. @param {any} state */
const threadOf = (state) => (state.fork ?? state.forkFrom)?.threadId ?? state.codexThreadId;

/**
 * Whether a turn’s message is the /compact command, run as Codex’s compaction (#425). Codex’s takes no instructions,
 * so any after it are left out rather than sent to the model as a prompt. @param {any} message
 */
const compacts = (message) => Boolean(message?.slash) && COMPACT.test(String(message.text ?? ''));

/**
 * Answers an app-server approval or elicitation request, unless the host already has (remote turns: `host` is
 * codex-remote.mjs’s createCodexHost, null here).
 * @param {any} ctx @param {any} host @param {(payload: any) => void} send @param {any} msg
 */
async function answerRequest(ctx, host, send, msg) {
  let reply;
  const asking = host ? host.asking(ctx, msg.id) : ctx;
  try {
    reply = { id: msg.id, result: await codexApproval(asking, msg) };
  } catch (error) {
    reply = { id: msg.id, error: { code: -32601, message: error.message } };
  }
  if (!host?.answered(msg.id)) send(reply);
}

/**
 * Opens the turn’s Codex thread (a fork at the saved point, a resume, or a new one), saves it, and starts the turn.
 * Returns turn/start’s answer, and the model it runs: the one it named, else the one Codex opened the thread with.
 * @param {any} ctx @param {(method: string, params?: any) => Promise<any>} request @param {(payload: any) => void} send
 * @param {string} cwd @param {any} session @param {any} message @param {NodeJS.Platform} platform
 */
async function startTurn(ctx, request, send, cwd, session, message, platform) {
  try {
    return await openAndStart(ctx, request, send, cwd, session, message, platform);
  } catch (e) {
    throw codexSaid(e); // a request Codex refused, as the person reads it
  }
}

/** The turn’s requests, from initialize to turn/start or thread/compact/start. Same params as startTurn. */
async function openAndStart(ctx, request, send, cwd, session, message, platform) {
  await request('initialize', { clientInfo: { name: 'postbox', title: 'Postbox', version: '0.2.0' } });
  send({ method: 'initialized', params: {} });
  const permissions = codexPermissions(ctx.persona, cwd);
  const mcpConfig = await codexMcpApprovalConfig(request, ctx.persona?.permissionMode);
  const { guide, message: turnMessage } = turnGuide(message, { ...ctx, session, brief: session?.brief, toolRules: CODEX_TOOL_RULES });
  const openConfig = codexOpenConfig(guide, mcpConfig);
  const model = codexModelOf(ctx.persona);
  const fork = ctx.state.fork ?? ctx.state.forkFrom;
  const sourceThreadId = threadOf(ctx.state);
  const compact = compacts(message);
  if (compact && !sourceThreadId) throw new Error('There’s nothing to compact yet: this agent has no Codex conversation.');
  const { opened, fresh } = await openCodexThread(ctx, request, { sourceThreadId, fork, cwd, model, openConfig, compact }).catch((e) => {
    throw codexRefusal(ctx, e);
  });
  const id = opened?.thread?.id ?? (fresh ? null : sourceThreadId);
  if (!id) throw new Error('Codex app-server did not return a thread id.');
  ctx.state.codexThreadId = id;
  ctx.saveState({ codexThreadId: id, fork: null, forkFrom: null, ...(compact ? { codexBrowserGuide: null } : {}) });
  // /compact is Codex’s own compaction of the thread, not a prompt (#425): it runs as a turn of its own.
  if (compact) return { started: await request('thread/compact/start', { threadId: id }), model: model ?? opened?.model ?? null };
  const { message: input, rememberGuide } = codexStartMessage(ctx, turnMessage, { id, fresh, platform, permissions });
  const pathOf = attachmentPaths(ctx, ctx.remote?.turn);
  const inputText = formatMessage(input, pathOf);
  const started = await request('turn/start', {
    threadId: id,
    input: codexInput(inputText, input, pathOf),
    ...(model ? { model } : {}),
    effort: codexEffortOf(ctx.persona),
    cwd,
    ...permissions,
  });
  rememberGuide();
  ctx.prompt?.({ guide, text: inputText }); // turn/start accepted it (server/turn-prompt.mjs, #1528)
  // A persona on Codex’s default names none: the model Codex opened the thread with is the one that runs (#1315).
  return { started, model: model ?? opened?.model ?? null };
}

function startUntilEnd(remote, ended, starting) {
  return remote ? Promise.race([starting, ended.then(() => null)]) : starting;
}

function reportStarted(ctx, started, model) {
  ctx.reported?.({
    ...(started?.turn?.model || model ? { model: started?.turn?.model ?? model } : {}),
    effort: started?.turn?.effort ?? codexEffortOf(ctx.persona),
  });
}

export class CodexAdapter {
  name = 'codex';
  /** None: Codex is given Postbox’s tools again at each process start, so it has nothing to load (tools-changed.mjs). */
  toolsReload = null;
  /**
   * @param {{ bin?: string, workRoot?: string, models?: string[], spawnImpl?: typeof spawn, kill?: typeof process.kill,
   *           listProcesses?: typeof listProcesses, platform?: NodeJS.Platform, remoteStopMs?: number }} opts  models: offered before
   *   Codex is asked (server/model-lists.mjs), then AUTO_MODEL, alone when there are none (Codex only on a host, #120), so the model
   *   field never falls back to Claude’s; remoteStopMs: a host’s stop deadline (process-group.mjs’s REMOTE_STOP_MS by default)
   */
  constructor({
    bin = findCodex(),
    workRoot = process.cwd(),
    models = [],
    spawnImpl = spawn,
    kill = process.kill,
    listProcesses: list = listProcesses,
    platform = process.platform,
    remoteStopMs,
  } = {}) {
    this.bin = bin;
    this.platform = platform;
    this.stops = { kill, list, remoteMs: remoteStopMs };
    this.workRoot = workRoot;
    this.spawn = spawnImpl;
    this.capabilities = { ...CODEX_CAPABILITIES, models: [...new Set([...models, AUTO_MODEL])] };
  }
  /**
   * Why a command can’t run now, or null (agent-commands.mjs): /compact with no Codex thread has nothing to compact
   * (#425). @param {string} line @param {any} state  the session’s saved state @param {string} handle
   */
  refuses(line, state, handle) {
    return compacts({ slash: true, text: line }) && !threadOf(state ?? {})
      ? `There’s nothing to compact yet: @${handle} has no Codex conversation. Send it a message first.`
      : null;
  }
  /**
   * The models its harness offers, for the model field (server/model-lists.mjs). Empty if it can’t list. listed: what
   * its CLI lists, by default this computer’s; for an agent on a host, the host’s (server/remote/hosts-models.mjs).
   * @param {() => Promise<string[]>} [listed]
   */
  listModels(listed = () => codexModels(this.bin, { spawnImpl: this.spawn })) {
    // AUTO_MODEL stays beside what Codex lists, as the constructor offers it.
    return listed().then((ids) => (ids.length ? [...new Set([...ids, AUTO_MODEL])] : []));
  }

  /** The folder the agent works in, by the rule every backend shares (folder.mjs). */
  folderFor(persona, project) {
    return agentFolder(persona, project, this.workRoot);
  }
  /**
   * Runs one turn, on a host with ctx.remote (#120: server/adapters/codex-remote.mjs).
   * @param {any} session @param {any} message @param {any} ctx
   */
  async deliver(session, message, ctx) {
    const remote = ctx.remote ?? null;
    const attach = remote?.attach ?? null;
    const cwd = remote ? remote.folder : await realFolder(await this.folderFor(ctx.persona, ctx.project));
    await refuseCodexTurn(ctx.persona, remote, this.workRoot); // a child here in a host’s copy (child-codex-trust.mjs)
    // Its own process group, so stopping the turn reaches everything the app-server started (#126); on a host, the daemon’s.
    /** @type {any} */
    const child = remote
      ? spawnRemoteCodex(remote, attach, cwd, this.bin, ctx.persona)
      : this.spawn(this.bin, appServerArgs(ctx, cwd, this.workRoot), { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: agentEnv(process.env), detached: true });
    const exitedP = new Promise((r) => {
      child.once('exit', r);
      child.once('close', r);
      child.once('error', r);
    });
    const record = recorderFor(ctx, process.env.POSTBOX_CODEX_RECORD);
    const stderr = stderrTail(child);
    const rl = createInterface({ input: child.stdout });
    let requestId = 1;
    let activeTurnId = null;
    const pending = new Map();
    let exited = false;
    /** @type {string | null} What Codex last said went wrong in this turn, for the turn’s failure to give as its reason (#61). */
    let reported = null;
    /** @type {(err?: Error) => void} */
    let finish = () => {};
    // The turn’s end: resolved when it completes or you stop it, rejected with why when it fails. It can fail before
    // it’s awaited (the app-server exits while it starts), so a rejection waits for the await below.
    const ended = new Promise((resolve, reject) => {
      finish = (err) => (err ? reject(err) : resolve(undefined));
    });
    ended.catch(() => {});
    // What Codex said, cleaned as other harnesses’ errors are before the person reads them (#1905, #1938).
    const why = (text, said = reported) => `${text}${said ? `: ${cleanSaid(said, SAID_MAX)}` : '.'}`;
    /** @type {(Error & { code?: string }) | null} how a remote turn ended, when that’s why it can’t finish */
    let endError = null;
    const host = remote ? createCodexHost(child, remote, attach) : null;
    const send = (payload) => child.stdin.write(`${JSON.stringify(payload)}\n`);
    const request = (method, params) =>
      new Promise((resolve, reject) => {
        const id = requestId++;
        pending.set(id, { resolve, reject, method });
        send({ id, method, params });
      });
    const mapper = codexTurnMapper(ctx, rl);
    const fail = (err) => {
      for (const x of pending.values()) x.reject(err);
      pending.clear();
    };
    const answer = (msg) => answerRequest(ctx, host, send, msg);
    const late = lateCommands(ctx, (msg) => {
      const result = mapper.push(msg);
      if (result?.completed) {
        const err =
          result.status === 'completed' ? undefined : codexError(why(`Codex turn ${result.status ?? 'did not complete'}`, reported ?? result.reason), result);
        if (err) fail(err);
        finish(err);
      } else if (result?.error) {
        reported = result.error;
        fail(codexError(cleanSaid(result.error, SAID_MAX), result));
      }
    });
    const onLine = async (line) => {
      const msg = parsed(line);
      if (!msg) return;
      record(line);
      if (host?.rebuilding) host.rebuild?.out(msg);
      if (msg.id != null && pending.has(msg.id)) {
        const item = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? item.reject(Object.assign(new Error(errorText(msg)), { code: msg.error.code })) : item.resolve(msg.result);
        return;
      }
      if (msg.id != null && msg.method) {
        // App-server initiated approval/elicitation request; one replayed after a restart waits for the rebuild (pickUp).
        if (!host?.rebuilding) await answer(msg);
        return;
      }
      if (host?.rebuilding && msg.id != null) return; // a response to the Postbox before the restart
      if (msg.method === 'turn/started' && !isSubagentTurn(msg.params)) activeTurnId = msg.params?.turn?.id ?? activeTurnId;
      late.read(msg);
    };
    rl.on('line', (line) => {
      if (host?.rebuilding) host.replay(line, onLine, fail);
      else void onLine(line).catch(fail);
    });
    failOnCutAnswer(child, pending, fail, () => !activeTurnId);
    child.on('error', (e) => {
      if (child.remote) endError ??= e;
      const err = new Error(
        /** @type {any} */ (e).code === 'ENOENT'
          ? 'Codex CLI is not installed or not on PATH. Install it, or set POSTBOX_CODEX_BIN.'
          : child.remote
            ? `Codex on the host stopped being reachable: ${e.message}`
            : `Codex app-server could not start: ${e.message}`,
      );
      fail(err);
      if (!child.remote) finish(err); // a remote turn ends at its close, which comes next and fails it with endError
    });
    child.on('close', (code) => {
      exited = true;
      endError ??= remoteEnd(child);
      // Its stderr’s last words, cleaned and never starting mid-character (#1938).
      const said = cleanTail(stderr(), 500);
      const how = `Codex app-server ${exitHow(code, child.signalCode)}${said ? ` (${said})` : ''}`;
      const err = endError ?? withSignal(new Error(why(code !== 0 ? how : 'Codex app-server exited before the turn completed')), child.signalCode);
      fail(err);
      finish(err);
    });
    // Stop asks Codex to interrupt the turn; the app-server itself is stopped as the turn ends, below.
    const onAbort = () => {
      const threadId = ctx.state.codexThreadId ?? host?.rebuild?.threadId; // one still being rebuilt: what the rebuild has
      const turnId = activeTurnId ?? host?.rebuild?.turnId;
      if (host?.rebuilding && host.rebuild) requestId = Math.max(requestId, host.rebuild.nextRequestId());
      if (!threadId || !turnId) return finish();
      const id = requestId++;
      send({ id, method: 'turn/interrupt', params: { threadId, turnId } });
      if (child.remote) void interruptReached(child, id).then(() => finish());
      else finish();
    };
    if (ctx.signal.aborted) onAbort();
    else ctx.signal.addEventListener('abort', onAbort, { once: true });
    try {
      if (attach && host) {
        const resume = (turnId, next) => {
          activeTurnId = turnId;
          requestId = Math.max(requestId, next);
        };
        return await pickUp(host, ctx, { ended, exited: () => exited, resume, answer, fail });
      }
      const startup = await startUntilEnd(remote, ended, startTurn(ctx, request, send, cwd, session, message, this.platform));
      if (!startup) return;
      const { started, model } = startup;
      activeTurnId = started?.turn?.id ?? activeTurnId;
      ctx.busy?.((text) => steer(request, ctx, activeTurnId, text));
      reportStarted(ctx, started, model);
      await ended;
    } finally {
      ctx.signal.removeEventListener('abort', onAbort);
      late.close();
      // The turn ends once the app-server's whole group has exited: SIGINT, then SIGKILL. Until then the session reads stopping,
      // so the next turn can't resume this Codex thread beside a process still running it (#126); a host that never says so is told to the turn (#2081).
      await mapper.close(exited ? undefined : () => stopApp(child, { ...this.stops, exited: exitedP, unkilled: ctx.unkilled, told: ctx.stopUnreached }));
    }
  }
}
