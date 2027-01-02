// A Codex app-server that outlives its turn (#1614): a turn that ends with a command of its own still running, in one of
// Codex’s background terminals, leaves the app-server up for it. Later messages start turns on the same thread in it, and
// the command’s end wakes the agent once, since Codex starts no turn itself (designs/architecture/background-processes.md,
// “Codex”). Once nothing runs, the app-server is stopped. Only on this computer, and not for a temporary agent, whose
// turn waits for its command instead (codex-late.mjs).

import { EventEmitter } from 'node:events';
import { isSubagentTurn, runningCommands } from '../../shared/codex-turns.mjs';
import { cleanSaid } from '../../shared/text-parts.mjs';
import { notTaken } from './claude-live-end.mjs';
import { codexTurnMapper } from './codex-browser-guide.mjs';
import { codexError } from './codex-mapper.mjs';
import { codexModelOf, codexPermissions, codexTurned, reportStarted, startInThread } from './codex-start.mjs';
import { steer } from './codex-steer.mjs';
import { codexSaid, SAID_MAX } from './codex-thread.mjs';
import { unheardCommands } from './codex-unheard.mjs';
import { folderOf } from './folder.mjs';
import { codexCommandsOf } from './job-shells.mjs';
import { stopJobUnder, stopOnAbort } from './process-group.mjs';
import { effortOf } from './setup.mjs';
import { postboxSkillsOn } from './skill-config.mjs';
import { unwrapShell } from './work-calls.mjs';

/** Whether a turn’s app-server may outlive it. @param {any} ctx */
export const mayOutlive = (ctx) => Boolean(ctx.live) && !ctx.remote && !ctx.lateCommands;

/** A turn’s end of the app-server’s lines: what its mapper closes, while the process reads on. */
export const turnLines = () => {
  const lines = new EventEmitter();
  return /** @type {any} */ (Object.assign(lines, { close: () => lines.emit('close') }));
};

/** How a turn Codex ended counts: nothing for one it completed, else why it failed. @param {any} result @param {string | null} reported */
export function endOf(result, reported) {
  if (result.status === 'completed') return undefined;
  const said = reported ?? result.reason;
  return codexError(`Codex turn ${result.status ?? 'did not complete'}${said ? `: ${cleanSaid(said, SAID_MAX)}` : '.'}`, result);
}

/** What the mode and Web settings let a turn do, as claude-grant.mjs reads a grant: whether a save narrows it. @param {any} persona */
function grantArgs(persona) {
  const mode = persona?.permissionMode === 'bypass' ? 'bypassPermissions' : 'auto';
  const web = Array.isArray(persona?.tools) && persona.tools.includes('web.fetch');
  return ['--permission-mode', mode, ...(web ? ['--allowedTools', 'web.fetch'] : [])];
}

/** @typedef {{ ctx: any, mapper: any, turnId: string | null, reported: string | null, stop: any, settle: (err?: any) => void }} LiveTurn */

class CodexLive {
  /**
   * @param {any} ctx  the first turn’s
   * @param {{ child: any, request: any, send: (m: any) => void, mapper: any, stop: (keep?: any[]) => Promise<any>, procs: any,
   *   argsFor: (ctx: any) => string[], cwd: string, workRoot: string, platform: NodeJS.Platform, session: any, message: any }} process
   *   stop: ends the app-server and what it runs, but the jobs it’s told to keep
   */
  constructor(ctx, process) {
    this.on = mayOutlive(ctx);
    this.first = ctx;
    this.p = process;
    this.live = ctx.live;
    this.commands = runningCommands();
    this.unheard = unheardCommands();
    /** @type {Map<string, { command: string, ctx: any }>} the commands a turn ended with still running, by item */
    this.jobs = new Map();
    /** @type {Map<string, string>} the turn each subagent’s thread works for */
    this.roots = new Map();
    this.outlived = false;
    this.ending = false;
    /** @type {Promise<any>} */
    this.gone = Promise.resolve();
    /** @type {LiveTurn | null} a later turn in the process */
    this.current = null;
    if (!this.on) return;
    this.folder = folderOf(ctx.persona, ctx.project, process.workRoot);
    this.started = this.startsWith(process.session, process.message, ctx);
    const grant = grantArgs(ctx.persona);
    this.live.control?.({
      // Its commands are its work: progress steps follow them (stallSteps).
      holding: () => ({ subagents: 0, looping: false, owed: 0, working: this.jobs.size > 0 }),
      grant: (/** @type {any} */ _session, /** @type {any[]} */ ...ctxs) => ({ now: grant, next: ctxs.map((c) => grantArgs(c.persona)) }),
    });
  }

  /** What a process started for this turn now would run with: a message enters only the process it would start itself. */
  startsWith(/** @type {any} */ session, /** @type {any} */ message, /** @type {any} */ ctx) {
    const { persona } = ctx;
    const { guide } = codexTurned(ctx, session, message, true);
    return JSON.stringify([this.p.argsFor(ctx), guide, codexModelOf(persona), effortOf(persona), codexPermissions(persona), postboxSkillsOn(persona)]);
  }

  /** Reads a message before the first turn does: true when it isn’t that turn’s. @param {any} msg */
  read(msg) {
    if (!this.on) return false;
    this.commands.read(msg);
    this.unheard.read(msg);
    const { item, itemId, turn, threadId } = msg.params ?? {};
    if (msg.method === 'turn/started' && isSubagentTurn(msg.params)) this.roots.set(threadId, turn.rootTurnId);
    const job = this.jobs.get(item?.id ?? itemId);
    if (job) {
      if (msg.method === 'item/completed') this.ended(item, job);
      return true;
    }
    const over = msg.method === 'turn/completed' && !isSubagentTurn(msg.params);
    if (!this.outlived) {
      if (over && turn?.status === 'completed' && !this.first.signal.aborted) this.leave(this.first, this.p.mapper, turn.id);
      return false;
    }
    // A subagent an earlier turn left working says nothing in this one: its words would read as the agent’s own.
    const root = this.roots.get(threadId);
    if (this.current && (!root || root === this.current.turnId)) this.push(this.current, msg, over);
    return true;
  }

  /**
   * A turn ends with these still running: each is a job of its own now. One that ended without the model hearing of it
   * was a job that has ended, so its agent is woken. @param {any} ctx @param {any} mapper @param {string} turnId
   */
  leave(ctx, mapper, turnId) {
    for (const item of this.commands.of(turnId)) {
      this.jobs.set(item.id, { command: item.command, ctx });
      mapper.background(item.id);
    }
    for (const item of this.unheard.take(turnId)) {
      const command = unwrapShell(item.command);
      ctx.job?.({ id: item.id, toolUseId: item.id, label: command, command, state: 'running' });
      this.ended(item, { ctx });
    }
  }

  /** A job ended: its agent is woken with what Codex says of it, which it tells no one else. @param {any} item @param {{ ctx: any }} job */
  ended(item, { ctx }) {
    this.jobs.delete(item.id);
    const failed = item.status !== 'completed' || (Number.isInteger(item.exitCode) && item.exitCode !== 0);
    if (this.ending || this.live.retiring()) return ctx.job?.({ id: item.id, state: 'stopped' });
    ctx.job?.({ id: item.id, state: failed ? 'failed' : 'done', wake: { exitCode: item.exitCode ?? null, output: String(item.aggregatedOutput ?? '') } });
    if (this.outlived && !this.current) this.endIfDone();
  }

  /** Stops the app-server once nothing runs in it: its token is refused from now. */
  endIfDone() {
    if (this.jobs.size || this.ending || this.live.retiring()) return;
    this.ending = true;
    this.live.retire();
    void this.end([]);
  }

  /** The first turn is over: whether the process runs on past it. A save that narrowed its grant meanwhile ends it. */
  outlives() {
    if (!this.on || !this.jobs.size || this.first.signal.aborted || !this.p.child.stdin.writable || this.live.retiring() || this.live.narrowed?.())
      return false;
    this.outlived = true;
    this.live.outlives();
    this.live.control({
      stop: (/** @type {any[]} */ keep) => this.stopKeeping(keep),
      // By its command alone, given the other jobs so it never takes theirs: a job no shell runs stops nothing, never
      // the one other command left (job-shells.mjs).
      stopJob: (/** @type {any} */ job) =>
        stopJobUnder(this.p.child, job, {
          ...this.p.procs,
          find: codexCommandsOf,
          jobs: [...this.jobs].map(([id, j]) => ({ id, command: unwrapShell(j.command) })),
        }),
      admit: (/** @type {any} */ session, /** @type {any} */ message, /** @type {any} */ ctx) => this.admit(session, message, ctx),
    });
    return true;
  }

  /** Ends the process: `gone` settles once its whole group has, which its exit waits for (closed). @param {any[]} keep */
  end(keep) {
    this.ending = true;
    const stopping = this.p.stop(keep);
    this.gone = stopping.then((r) => r.gone).catch(() => {});
    return stopping;
  }

  /** Ends the process, and reports the jobs it kept running. @param {any[]} [keep] */
  async stopKeeping(keep = []) {
    const r = await this.end(keep);
    for (const k of r.kept) this.first.job?.({ id: k.id, kept: true, pgid: k.pgid, groups: k.groups });
    return r;
  }

  /**
   * What starts a turn for `message` in the idle process, or null: the message waits for the process to exit.
   * @param {any} session @param {any} message @param {any} ctx
   */
  admit(session, message, ctx) {
    if (this.current || this.ending || !this.jobs.size || this.live.retiring() || !this.p.child.stdin.writable) return null;
    const { codexThreadId, fork, forkFrom } = ctx.state;
    if (codexThreadId !== this.first.state.codexThreadId || fork || forkFrom) return null;
    if (folderOf(ctx.persona, ctx.project, this.p.workRoot) !== this.folder || this.startsWith(session, message, ctx) !== this.started) return null;
    return () => new Promise((resolve, reject) => this.start(session, message, ctx, { resolve, reject }));
  }

  /** @param {any} session @param {any} message @param {any} ctx @param {{ resolve: (v: any) => void, reject: (e: any) => void }} done */
  start(session, message, ctx, { resolve, reject }) {
    const mapper = codexTurnMapper(ctx, turnLines());
    const { request, send } = this.p;
    /** @type {LiveTurn} */
    const turn = { ctx, mapper, turnId: null, reported: null, stop: null, settle: () => {} };
    turn.settle = (err) => {
      if (this.current === turn) this.current = null;
      turn.stop.off();
      void mapper.close();
      if (err) reject(err);
      else resolve({});
    };
    this.current = turn;
    turn.stop = stopOnAbort(ctx.signal, () => {
      const threadId = ctx.state.codexThreadId;
      if (turn.turnId) send({ id: `stop:${turn.turnId}`, method: 'turn/interrupt', params: { threadId, turnId: turn.turnId } });
      return this.stopKeeping(Array.isArray(ctx.signal.reason?.keepJobs) ? ctx.signal.reason.keepJobs : []);
    });
    const { cwd, platform } = this.p;
    startInThread(ctx, request, { id: ctx.state.codexThreadId, fresh: false, cwd, platform, turned: codexTurned(ctx, session, message, true) }).then(
      ({ started, model }) => {
        turn.turnId = started?.turn?.id ?? turn.turnId;
        ctx.live?.accepted?.();
        ctx.busy?.((/** @type {string} */ text) => steer(request, ctx, turn.turnId, text));
        reportStarted(ctx, started, model);
      },
      (e) => {
        if (this.current !== turn || ctx.signal.aborted || this.ending) return; // the process’s close ends it
        turn.settle(codexSaid(e));
        this.endIfDone();
      },
    );
  }

  /** @param {LiveTurn} turn @param {any} msg @param {boolean} over */
  push(turn, msg, over) {
    if (msg.method === 'turn/started' && !isSubagentTurn(msg.params)) turn.turnId = msg.params?.turn?.id ?? turn.turnId;
    if (over && !turn.ctx.signal.aborted) this.leave(turn.ctx, turn.mapper, msg.params.turn.id);
    const result = turn.mapper.push(msg);
    if (result?.error) turn.reported = result.error;
    // A stopped turn ends once the process has gone, as its first turn does.
    if (!result?.completed || turn.ctx.signal.aborted || this.live.retiring()) return;
    turn.settle(endOf(result, turn.reported));
    this.endIfDone();
  }

  /** What an approval Codex asks for is shown on: the turn that runs, or none between turns. */
  asking() {
    if (!this.outlived) return this.first;
    return this.current?.ctx ?? null;
  }

  /** The process closed: true when its first turn had ended, so nothing else hears it. @param {Error} err  how it ended */
  closed(err) {
    if (!this.outlived) return false;
    const turn = this.current;
    if (!this.ending && !this.live.retiring() && this.jobs.size) this.first.workLost?.({ names: [], jobs: true, by: 'Codex' });
    // A wrapper can exit while the Codex under it still holds the thread, which the next turn resumes (#126).
    if (!turn) void this.gone.then(() => this.live.exited());
    else
      turn.stop.settle(() => {
        turn.settle(endAtClose(turn, err));
        this.live.exited();
      });
    return true;
  }
}

/** How a turn ends as its process closes under it: stopped, never taken (it waits again), or failed. @param {LiveTurn} turn @param {Error} err */
function endAtClose(turn, err) {
  if (turn.ctx.signal.aborted) return undefined;
  return turn.turnId ? err : notTaken();
}

/** @param {ConstructorParameters<typeof CodexLive>[0]} ctx @param {ConstructorParameters<typeof CodexLive>[1]} process */
export const codexLive = (ctx, process) => new CodexLive(ctx, process);
