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
import { startFailed } from '../error-words.mjs';
import { LOCK as DATA_FOLDER_LOCK } from '../home.mjs';
import { codexApproval } from './codex-approval.mjs';
import { codexTurnMapper } from './codex-browser-guide.mjs';
import { lateCommands } from './codex-late.mjs';
import { codexLive, endOf, mayOutlive, turnLines } from './codex-live.mjs';
import { codexError, errorText } from './codex-mapper.mjs';
import { postboxMcpApprovalArgs } from './codex-mcp-policy.mjs';
import { CODEX_MEMORY_OFF } from './codex-memory.mjs';
import { codexModels, findCodex } from './codex-models.mjs';
import { codexContextWindowArgs, codexWebSearchArgs } from './codex-network.mjs';
import { CODEX_CAPABILITIES, createCodexHost, interruptReached, pickUp, remoteEnd, spawnRemoteCodex, stopApp } from './codex-remote.mjs';
import { compacts, reportStarted, startTurn, startUntilEnd, threadOf } from './codex-start.mjs';
import { steer } from './codex-steer.mjs';
import { failOnCutAnswer, SAID_MAX } from './codex-thread.mjs';
import { exitHow, withSignal } from './exit-how.mjs';
import { agentFolder } from './folder.mjs';
import { codexShellsOf } from './job-shells.mjs';
import { listProcesses, REMOTE_STOP_MS } from './process-group.mjs';
import { AUTO_MODEL, POSTBOX_SERVER, recorderFor } from './setup.mjs';
import { stderrTail } from './stderr-tail.mjs';
import { inCheckoutData } from './steering.mjs';
import { ADVISOR_MS } from './try-run.mjs';

export { createCodexMapper } from './codex-mapper.mjs';
export { codexModels, codexVersion, findCodex } from './codex-models.mjs';
export { CODEX_CAPABILITIES, codexRemoteConfigArgs, createCodexRebuild } from './codex-remote.mjs';
export { codexModelOf, codexPermissions } from './codex-start.mjs';
export { codexApproval };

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

export function codexConfigArgs(mcpUrl) {
  // Codex's -c overrides are TOML expressions. JSON string quoting is valid TOML basic-string quoting. Codex cuts an MCP
  // tool call at 60 seconds unless tool_timeout_sec says otherwise (designs/architecture/remote-protocol.md,
  // “Prompts and tool calls”), and ask_advisor waits up to ADVISOR_MS for its answer: Postbox’s own limit should end it,
  // with a reason, not Codex’s.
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
 * by `postbox.lock`, which Postbox keeps there, as well as at a `.git`, so it doesn’t load the checkout’s rules for
 * developing Postbox (designs/backends.md, “Folders”). A project whose folder is the checkout, or a data folder in no
 * repository, is left as it is.
 * @param {string} folder  the agent’s working folder @param {string} dataDir  Postbox’s data folder
 * @returns {string[]}
 */
export function codexSteeringArgs(folder, dataDir) {
  return inCheckoutData(folder, dataDir) ? ['-c', `project_root_markers=${JSON.stringify(['.git', DATA_FOLDER_LOCK])}`] : [];
}

/**
 * Answers an app-server approval or elicitation request, unless the host already has (remote turns: `host` is
 * codex-remote.mjs’s createCodexHost, null here).
 * @param {any} ctx @param {any} host @param {(payload: any) => void} send @param {any} msg
 */
async function answerRequest(ctx, host, send, msg) {
  let reply;
  if (!ctx) return send({ id: msg.id, error: { code: -32601, message: 'No turn is running to ask in.' } });
  const asking = host ? host.asking(ctx, msg.id) : ctx;
  try {
    reply = { id: msg.id, result: await codexApproval(asking, msg) };
  } catch (error) {
    reply = { id: msg.id, error: { code: -32601, message: error.message } };
  }
  if (!host?.answered(msg.id)) send(reply);
}

/** Why the app-server couldn’t start, or a host’s can’t be reached. @param {any} child @param {any} e */
function startError(child, e) {
  if (e.code === 'ENOENT') return new Error('Codex CLI is not installed or not on PATH. Install it, or set POSTBOX_CODEX_BIN.');
  return new Error(child.remote ? `Codex on the host stopped being reachable: ${e.message}` : startFailed('Codex', e, 'POSTBOX_CODEX_BIN'));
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
    this.stops = { kill, list, find: codexShellsOf, remoteMs: remoteStopMs };
    this.how = { platform, takeBackMs: remoteStopMs ?? REMOTE_STOP_MS };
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
   * @param {(signal?: AbortSignal) => Promise<string[]>} [listed] @param {AbortSignal} [signal]  stops this computer’s CLI
   */
  listModels(listed = (signal) => codexModels(this.bin, { spawnImpl: this.spawn, signal }), signal = undefined) {
    // AUTO_MODEL stays beside what Codex lists, as the constructor offers it.
    return listed(signal).then((ids) => (ids.length ? [...new Set([...ids, AUTO_MODEL])] : []));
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
    const mapper = codexTurnMapper(ctx, turnLines());
    const fail = (err) => {
      for (const x of pending.values()) x.reject(err);
      pending.clear();
    };
    const stop = (keep = [], o = {}) => stopApp(child, { ...this.stops, keep, exited: exitedP, unkilled: ctx.unkilled, ...o });
    const live = codexLive(ctx, {
      ...{ child, request, send, mapper, stop, cwd, session, message, workRoot: this.workRoot, platform: this.how.platform, procs: this.stops },
      argsFor: (/** @type {any} */ c) => appServerArgs(c, cwd, this.workRoot),
    });
    const answer = (msg) => answerRequest(live.asking(), host, send, msg);
    const late = lateCommands(ctx, (msg) => {
      const result = mapper.push(msg);
      if (result?.completed) {
        const err = endOf(result, reported);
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
      if (!live.read(msg)) late.read(msg);
    };
    rl.on('line', (line) => {
      if (host?.rebuilding) host.replay(line, onLine, fail);
      else void onLine(line).catch(fail);
    });
    failOnCutAnswer(child, pending, fail, () => !activeTurnId);
    child.on('error', (e) => {
      if (child.remote) endError ??= e;
      const err = startError(child, e);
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
      live.closed(err);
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
      const startup = await startUntilEnd(remote, ended, startTurn(ctx, request, send, cwd, session, message, { ...this.how, wakes: mayOutlive(ctx) }));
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
      const runsOn = !exited && live.outlives();
      if (!runsOn) rl.close();
      await mapper.close(exited || runsOn ? undefined : () => stop([], { told: ctx.stopUnreached }));
    }
  }
}
