// The Claude Code backend: each turn runs the claude CLI you’re already signed in to, in print mode with stream-json,
// and resumes the thread’s Claude Code session next turn. Postbox never sees a key or a token: the CLI uses your own
// sign-in. claude-code-args.mjs builds its arguments, which designs/architecture/agent-setup.md explains;
// claude-stdin.mjs holds its stdin open (#1975), process-group.mjs stops its group (#126), and claude-code-remote.mjs
// holds what only a host needs (#120). POSTBOX_CLAUDE_RECORD=<folder> saves each turn’s raw stream, for test fixtures.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { startFailed } from '../error-words.mjs';
import { claudeModels } from '../remote/host/harness-models.mjs';
import { messageParts } from './attached-pictures.mjs';
import { addDirsFor } from './claude-admit.mjs';
import { findClaude } from './claude-bin.mjs';
import { claudeEnv, quietTools, runArgs } from './claude-code-args.mjs';
import { attachmentPaths, CLAUDE_CODE_CAPABILITIES, checkRemoteClaude, hostTurns, remoteGuide, remoteTurn } from './claude-code-remote.mjs';
import { hostJobs, keepsJobs } from './claude-host-jobs.mjs';
import { liveTurns } from './claude-live.mjs';
import { SIZE_LIMIT_START_TEXT } from './claude-result.mjs';
import { runEnd } from './claude-run-end.mjs';
import { inputArgs, promptIn, streamInput } from './claude-stdin.mjs';
import { createStreamMapper } from './claude-stream.mjs';
import { lostWork, tellLost } from './claude-subagent-work.mjs';
import { windowFor } from './context-usage.mjs';
import { agentFolder, forgetMemory } from './folder.mjs';
import { FRESH_START_TEXT, formatMessage, turnGuide } from './guide.mjs';
import { noteLookLine } from './guide-look.mjs';
import { personaGuideUpdate, saveGuideRevision } from './persona-guide.mjs';
import { listProcesses, stopJobUnder, stopOnAbort, stopTurn } from './process-group.mjs';
import { recordOnceWritten } from './prompt-sent.mjs';
import { effortOf, recorderFor } from './setup.mjs';
import { stderrTail } from './stderr-tail.mjs';

export { claudeVersion, findClaude } from './claude-bin.mjs';
export { claudeArgs } from './claude-code-args.mjs';
export { CLAUDE_CODE_CAPABILITIES, remoteClaudeProblem } from './claude-code-remote.mjs';

/**
 * Where a forked session starts: the checkpoint of the message it branched from, or, for a reply from
 * before checkpoints were kept, the latest point of the session it forks.
 */
export function forkPoint(state) {
  if (state.fork?.claudeSessionId) return state.fork;
  const from = state.forkFrom?.claudeSessionId;
  return from ? { claudeSessionId: from } : null;
}

/**
 * Reads the CLI’s stream-json from `child` into `mapper`, handing each line to recorderFor (POSTBOX_CLAUDE_RECORD), and
 * saving the session ID when the init event names a new one, and handing each event to `read` (promptIn’s).
 * Attached after the prompt is written, in the same tick, so no line can come before it.
 * @param {any} ctx @param {any} child @param {{ push: (e: any) => void }} mapper  the turns’ router (claude-live.mjs)
 * @param {(e: any) => void} read @param {() => void} [line]  called after each line, whatever it held
 */
function readStream(ctx, child, mapper, read, line = () => {}) {
  const record = recorderFor(ctx, process.env.POSTBOX_CLAUDE_RECORD);
  const event = (/** @type {string} */ text) => {
    if (!text.trim()) return;
    record(text);
    let e;
    try {
      e = JSON.parse(text);
    } catch {
      return; // not every line has to be JSON (a warning, say)
    }
    try {
      mapper.push(e);
    } catch (err) {
      console.error(`Postbox couldn’t read a Claude Code event: ${err.message}`);
    }
    if (e.type === 'system' && e.subtype === 'init' && e.session_id && e.session_id !== ctx.state.claudeSessionId) {
      ctx.saveState({ claudeSessionId: e.session_id });
    }
    read(e);
  };
  createInterface({ input: child.stdout }).on('line', (text) => {
    event(text);
    line();
  });
}

/**
 * Why Claude Code didn’t start on this computer, by its code: Node’s own text names the CLI’s place (#732).
 * @param {any} e  the spawn’s error
 */
function unstarted(e) {
  if (e.code === 'ENOENT') return 'Claude Code isn’t installed, or isn’t on the PATH. Install it, or set POSTBOX_CLAUDE_BIN.';
  return startFailed('Claude Code', e, 'POSTBOX_CLAUDE_BIN');
}

export class ClaudeCodeAdapter {
  name = 'claude-code';
  /** A claude too old for FRESH_PROMPT keeps the tools of its first turn (#2533), so after an upgrade it loads them again (tools-changed.mjs). */
  toolsReload = 'Load them again before you use them, with ToolSearch.';
  capabilities = CLAUDE_CODE_CAPABILITIES;

  /**
   * @param {{ bin?: string, workRoot: string, spawnImpl?: typeof spawn, kill?: import('./process-group.mjs').KillFn,
   *           listProcesses?: () => Promise<import('./process-group.mjs').Proc[]>, version?: string | null }} opts
   *   kill and listProcesses: how Stop signals and finds processes; tests pass fakes. version: the claude found as Postbox
   *   started, which decides its turns’ flags here (claude-code-args.mjs, takesFreshPrompt)
   */
  constructor({ bin = findClaude(), workRoot, spawnImpl = spawn, kill = process.kill, listProcesses: list = listProcesses, version = null }) {
    this.bin = bin;
    this.version = version;
    this.workRoot = workRoot;
    this.spawn = spawnImpl;
    this.kill = kill;
    this.list = list;
  }

  /**
   * The models its harness offers, for the model field (server/model-lists.mjs). Empty if it can’t list. listed: what
   * its CLI lists, by default this computer’s; for an agent on a host, the host’s (server/remote/hosts-models.mjs).
   * @param {(signal?: AbortSignal) => Promise<string[]>} [listed] @param {AbortSignal} [signal]  stops this computer’s CLI
   */
  listModels(listed = (signal) => claudeModels(this.bin, { spawnImpl: this.spawn, signal }), signal = undefined) {
    return listed(signal);
  }

  /** The folder the agent works in, by the rule every backend shares (folder.mjs). */
  folderFor(persona, project) {
    return agentFolder(persona, project, this.workRoot);
  }

  /**
   * Forgets a deleted persona (#208): its memory folders.
   */
  forget(persona) {
    return forgetMemory(this.workRoot, persona);
  }

  async deliver(session, message, ctx) {
    const persona = ctx.persona;
    const remote = ctx.remote ?? null;
    const attach = remote?.attach?.turn ?? null;
    if (remote) checkRemoteClaude(remote, Boolean(attach));
    const cwd = remote ? remote.folder : await this.folderFor(persona, ctx.project);
    // On a host, each attachment is its copy in the folder of the host turn the message goes to.
    const turned = turnGuide(message, {
      persona,
      session,
      handles: ctx.handles,
      room: ctx.room,
      asked: ctx.asked,
      roomFiles: ctx.roomFiles,
      standIn: ctx.standIn,
      headroom: ctx.headroom,
      running: ctx.running,
      places: ctx.places,
      browser: ctx.browser,
      picks: ctx.picks,
      project: ctx.project,
      brief: session?.brief,
      // Here the process outlives its turn, and its background work’s end starts one (claude-live.mjs). On a host, the
      // turn leaves its jobs running and Postbox wakes the agent (claude-host-jobs.mjs), where the host can keep them.
      jobsWake: !remote || keepsJobs(remote),
    });
    const update = attach ? '' : personaGuideUpdate(persona, ctx.state, message, { fork: !ctx.state.claudeSessionId && Boolean(forkPoint(ctx.state)) });
    const promptOn = (/** @type {string | null} */ turn) => noteLookLine(ctx, update + formatMessage(turned.message, attachmentPaths(ctx, turn)));
    const guide = remote ? remoteGuide(turned.guide, cwd, ctx.addDirs ?? []) : turned.guide;
    // The project’s folder, and the folders the person added for this conversation (#66). On a host, none: they’re
    // paths on this computer, and the project’s folder there is cwd.
    const addDirs = remote ? [] : addDirsFor(ctx, cwd);
    // A turn already on the host, after a restart: replayed, never started again, so it keeps the environment and the
    // quiet tools it started with (quietTools), and needs no message for them.
    if (attach) {
      await this.run({ ctx, cwd, prompt: promptOn(attach), guide, resume: true, sessionId: ctx.state.claudeSessionId ?? null, turn: attach, attach: true });
      return;
    }
    const fork = !ctx.state.claudeSessionId ? forkPoint(ctx.state) : null;
    const hostTurn = hostTurns(remote);
    let turn = await hostTurn();
    // A session a live process found too large, forgotten there (claude-live.mjs): this fresh start says why, once.
    const owed = ctx.state.sizeLimitStart === true && !ctx.state.claudeSessionId;
    if (ctx.state.sizeLimitStart) ctx.saveState({ sizeLimitStart: null });
    let first = await this.run({
      ctx,
      message,
      cwd,
      addDirs,
      prompt: (owed ? `[Postbox] ${SIZE_LIMIT_START_TEXT}\n\n` : '') + promptOn(turn),
      guide,
      resume: Boolean(ctx.state.claudeSessionId),
      sessionId: ctx.state.claudeSessionId,
      fork,
      turn,
    });
    // A branch point Claude Code can no longer find (#61): fork from the conversation’s latest point instead,
    // once. The fork is saved without its uuid first, so a later turn never goes back to the bad one.
    if (first.missingForkPoint && fork) {
      const latest = { claudeSessionId: fork.claudeSessionId };
      ctx.saveState({ claudeSessionId: null, fork: latest });
      const note = '[Postbox] This thread couldn’t start at the message it branched from, so it starts from the conversation’s latest message.\n\n';
      turn = await hostTurn();
      first = await this.run({ ctx, message, cwd, addDirs, prompt: note + promptOn(turn), guide, resume: false, sessionId: null, fork: latest, turn });
    }
    // A session Claude Code no longer has (its history was cleared), or one too large to go on (#674), starts over, once.
    if (first.missingSession || first.tooLarge) {
      // One too large forgets where it forked from too, or the next turn would fork that conversation again. New
      // threads no longer fork (#228), so this guards a thread saved before that.
      ctx.saveState({ claudeSessionId: null, ...(first.tooLarge ? { fork: null, forkFrom: null } : {}) });
      const note = `[Postbox] ${first.tooLarge ? SIZE_LIMIT_START_TEXT : FRESH_START_TEXT}\n\n`;
      turn = await hostTurn();
      first = await this.run({ ctx, message, cwd, addDirs, prompt: note + promptOn(turn), guide, resume: false, sessionId: null, turn });
    }
    if (!ctx.signal?.aborted && !first.missingSession && !first.missingForkPoint && !first.tooLarge) saveGuideRevision(ctx, message);
  }

  /**
   * @param {{ ctx: any, cwd: string, addDirs?: string[], prompt: string, guide: string, resume: boolean, sessionId: string|null, fork?: any,
   *   turn: string | null, attach?: boolean, message?: any }} o  turn: the host turn this run is, on a host (null here);
   *   attach: it’s already there, after a restart; message: the turn’s, which decides its quiet tools (quietTools)
   */
  run({ ctx, cwd, addDirs = [], prompt, guide, resume, sessionId, fork = null, turn, attach = false, message }) {
    const id = sessionId ?? randomUUID();
    // A resume (not a fork, not a fresh start) of a turn the host lost goes on with it (D2).
    const remote = ctx.remote && turn ? remoteTurn(ctx.remote, cwd, turn, Boolean(resume && !fork && ctx.remote.resumeInterrupted), attach, message) : null;
    const args = [...runArgs(this.workRoot, { ctx, cwd, id, resume, guide, addDirs, fork, remote, version: this.version }), ...inputArgs(remote, message)];
    const mapper = createStreamMapper(ctx, { contextWindow: ctx.state.contextWindow ?? windowFor(ctx.persona.model), effort: effortOf(ctx.persona) });
    // A subagent’s permission prompt arrives at Postbox’s MCP tool with its id; the stream knows its name.
    ctx.subagentNames?.((ids) => mapper.who(ids));
    // A fork gets its own id from Claude Code, saved when the init event arrives.
    if (!resume && !fork) ctx.saveState({ claudeSessionId: id });
    return new Promise((resolve, reject) => {
      let child;
      try {
        // Its own process group, so Stop reaches everything under a launcher too (#126).
        // On a host, cwd and env are the remote spawn’s own (remoteTurn): these are ignored there.
        child = (remote ? remote.spawnImpl : this.spawn)(this.bin, args, { cwd, env: claudeEnv(message), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
      } catch (e) {
        reject(new Error(remote ? `Couldn’t start Claude Code on the host: ${e.message}` : startFailed('Claude Code', e, 'POSTBOX_CLAUDE_BIN')));
        return;
      }
      let finished = false;
      const exited = new Promise((r) => {
        child.once('exit', r);
        child.once('close', r);
        child.once('error', r);
      });
      const procs = { kill: this.kill, list: this.list };
      // Stop: the background jobs the runtime asked to keep running (ctx.signal.reason.keepJobs) are kept, and
      // reported with their process group so the person can stop them later. On a host none is kept (the daemon stops
      // the whole turn): one the runtime asked to keep anyway is reported stopped, not kept.
      const stop = stopOnAbort(ctx.signal, () => {
        const keep = Array.isArray(ctx.signal.reason?.keepJobs) ? ctx.signal.reason.keepJobs : [];
        return stopTurn(child, { keep, exited, ...procs, unkilled: ctx.unkilled }).then((r) => {
          for (const k of r.kept) ctx.job?.({ id: k.id, kept: true, pgid: k.pgid, groups: k.groups });
          if (remote) for (const k of keep) if (typeof k?.id === 'string') ctx.job?.({ id: k.id, state: 'stopped' });
          return r;
        });
      });
      // A background job’s own Stop, while the CLI waits for it. Not offered on a host (stopJobUnder would refuse it
      // there too): the runtime then says the job can’t be reached, and to stop the agent.
      if (!remote) ctx.control?.({ stopJob: (job) => stopJobUnder(child, job, procs) });
      child.on('error', (e) => reject(new Error(remote ? `Claude Code couldn’t run on the host: ${e.message}` : unstarted(e))));
      child.stdin.on('error', () => {});
      // Recorded once the CLI, or its host, has it (prompt-sent.mjs). An attach replays what was sent.
      const written = attach ? undefined : recordOnceWritten(ctx, child, { guide, text: prompt });
      const stderr = stderrTail(child);
      // The process’s turns: this run’s, then any the CLI starts itself once it has outlived this one (claude-live.mjs).
      // At the limit the process retires first, so its token is refused from then (#126), and ends as Stop ends it.
      const atLimit = () => {
        ctx.live?.retire();
        return stopTurn(child, { exited, ...procs, unkilled: ctx.unkilled });
      };
      const read = promptIn(child, prompt, written, { held: !remote, end: atLimit, pictures: messageParts(message), stream: streamInput(remote, message) });
      const end = (/** @type {Error | null} */ err) => {
        finished = true;
        stop.off();
        if (err) reject(err);
        else resolve({});
      };
      const turns = liveTurns({ ctx, mapper, end }, { child, read, exited, procs, args, cwd, workRoot: this.workRoot, quiet: quietTools(message) });
      const kept = remote && keepsJobs(ctx.remote) ? hostJobs({ ctx, child }) : null;
      const work = lostWork();
      const done = (code) => {
        kept?.closed();
        if (turns.close(code, stderr())) return tellLost(ctx, work); // it outlived its first turn (claude-live.mjs)
        if (finished) return;
        finished = true;
        stop.off();
        tellLost(ctx, work);
        const ran = runEnd({ ctx, mapper, code, signal: child.signalCode, stderr: stderr(), fork, resume, attach, remote });
        if (ran.error) return reject(ran.error);
        resolve(ran.value);
      };
      // A stopped turn ends once its CLI’s whole group has exited, even if something it started still holds its output
      // open, so the session’s next turn never runs beside it (#126).
      const settle = (code) => stop.settle(() => done(code));
      child.on('close', settle);
      child.on('exit', (code) => {
        if (ctx.signal.aborted) settle(code);
      });
      const readEach = (/** @type {any} */ e) => {
        turns.read(e);
        work.read(e);
        kept?.read(e);
      };
      readStream(ctx, child, turns, readEach, kept?.line);
    });
  }
}
