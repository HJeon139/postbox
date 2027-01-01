// A Claude Code process that outlives its turn: the turn ends at its result, the process runs on, and each turn the CLI
// starts itself gets a mapper of its own (designs/508/1975-live-process.md, “The adapter’s side”). A backend or a turn
// without ctx.live never gets here.

import { readRules } from './attached-files.mjs';
import { messageParts } from './attached-pictures.mjs';
import { admitted, grantOf } from './claude-admit.mjs';
import { endAtResult, notTaken } from './claude-live-end.mjs';
import { movedSubagents } from './claude-moved-subagents.mjs';
import { nudges } from './claude-nudge.mjs';
import { byCli, isEcho, turnStart } from './claude-reports-owed.mjs';
import { exitFailure, sessionTooLarge } from './claude-result.mjs';
import { userLine } from './claude-stdin.mjs';
import { createStreamMapper } from './claude-stream.mjs';
import { callsBetween } from './claude-subagent-work.mjs';
import { windowFor } from './context-usage.mjs';
import { saveGuideRevision } from './persona-guide.mjs';
import { stopJobUnder, stopOnAbort, stopTurn } from './process-group.mjs';
import { recordOnceWritten } from './prompt-sent.mjs';
import { effortOf } from './setup.mjs';

/**
 * A turn’s mapper, as run() makes the first’s. `persona` is the one the process started with, for a turn the CLI starts
 * itself in it: the effort it reports is the process’s, not a setting saved since (found in review of #2175).
 * @param {any} ctx @param {any} [persona]
 */
export function mapperFor(ctx, persona = ctx.persona) {
  const mapper = createStreamMapper(ctx, { contextWindow: ctx.state.contextWindow ?? windowFor(persona.model), effort: effortOf(persona) });
  ctx.subagentNames?.((/** @type {any} */ ids) => mapper.who(ids));
  return mapper;
}

/**
 * @typedef {{ ctx: any, mapper: any, settle: (err: any) => void, stop?: any, written?: boolean, accepted?: boolean, owed: Owed[] }} LiveTurn
 *   a turn in the process; `written`, one whose message Postbox wrote into it; `accepted`, once the CLI replayed that
 *   message; `owed`, the lines written into it that the CLI hasn’t replayed yet, in the order they were written
 * @typedef {{ own: boolean, entries?: string[] }} Owed  a line owed its replay: the turn’s own message, whose replay
 *   marks all it took, or one written into it later, whose replay marks only its own entries (`entries`, #1975 slice 3)
 */

/**
 * Routes the process’s events to its turns. `first` is the run’s own turn: its ctx and mapper, and how its run ends
 * (end: called once with its error or null; run() turns its Stop off then). readStream pushes each event to push(), and
 * reads it with read(); the process’s close asks close(), which takes it (true) once the first turn has ended.
 */
class LiveTurns {
  /**
   * @param {{ ctx: any, mapper: any, end: (err: Error | null) => void }} first
   * @param {{ child: any, read: any, exited: Promise<any>, procs: any, args?: string[], cwd?: string, workRoot?: string, quiet?: string[] }} process
   *   args, cwd, workRoot: what the process started with, which a message must match to enter it (claude-admit.mjs);
   *   quiet: the tools its environment lets a turn end quietly after (claude-code-args.mjs, quietTools)
   */
  constructor(first, { child, read, exited, procs, args = [], cwd = '', workRoot = '', quiet = [] }) {
    this.live = first.ctx.live;
    this.firstCtx = first.ctx;
    this.child = child;
    this.procs = procs;
    this.stdinRead = read;
    // The rules its first turn alone had, for that turn only: those the person allowed once, which keep any later
    // message out (#2156), and a Read rule for each attached file, which a later turn doesn’t need (claude-admit.mjs).
    const allowedOnce = first.ctx.allowOnce ?? [];
    this.started = { args, cwd, workRoot, quiet, allowedOnce: allowedOnce.length > 0, scoped: [...allowedOnce, ...readRules(first.ctx.readFiles ?? [])] };
    /** @type {string | null} the Claude Code session the process runs, from its init */
    this.session = null;
    /** @type {LiveTurn | null} a message written into the idle process, whose turn starts at the next init */
    this.writing = null;
    /** @type {LiveTurn | null} */
    this.current = { ctx: first.ctx, mapper: first.mapper, settle: first.end, owed: [{ own: true }] };
    /** @type {any[] | null} the events, from its init on, of a turn the CLI started while a Postbox turn still held the
     * agent (begun but not yet written in, or ended at its result but not yet closed): read once that turn ends (resume) */
    this.waiting = null;
    /** @type {{ code: number | null, stderr: string } | null} how the process closed while a turn of the CLI’s waited */
    this.closedWith = null;
    this.outlived = false;
    /** Whether a turn found the process’s session too large to go on (#674): no later turn saves it back (endAtResult). */
    this.forgotten = false;
    /** @type {any[]} the mappers of turns that have ended in this process with a task still running, which hear its end */
    this.earlier = [];
    /** @type {Map<string, any>} each task still running (task_started) by id, and the mapper of the turn that started it */
    this.owner = new Map();
    // A message that waits while the agent only waits for its subagents. A process whose rules were for its first turn
    // alone takes none (admit), so nothing is moved for it.
    this.moved = movedSubagents({
      write: (line) => child.stdin.write(line),
      wanted: () => !this.started.allowedOnce && !child.stdin.writableEnded && !this.live?.retiring() && this.live?.messageWaits?.() === true,
    });
    // What the runtime says to a turn that has run for long. A host’s process takes no input after its first message.
    this.nudges = nudges({
      write: (line) => child.stdin.write(line),
      turn: () => this.current,
      can: () => !child.stdin.writableEnded && !this.live?.retiring(),
    });
    if (this.live) this.nudges.offer(first.ctx);
    /** Ends the process and what it runs, keeping these jobs; nothing once it has closed (gone). @param {any[]} keep */
    this.stopWith = (keep) => (this.closedWith ? gone : stopTurn(child, { keep, exited, ...procs, unkilled: first.ctx.unkilled }));
    /** @param {any} e */
    this.read = (e) => this.readEvent(e);
    // From the spawn, not only once the first turn has ended: a save while the first turn runs with work listed asks too
    // (#2156, found in review of #2173), so it reads what holds the process and the grant it started with. A runtime
    // without the hook (a remote host’s, which runs no live process here) registers nothing.
    this.live?.control?.({
      free: () => this.moved.free(),
      holding: () => ({ ...this.stdinRead.holding(), owed: this.stdinRead.owed?.() ?? 0 }),
      grant: grantOf(this.started),
    });
  }

  /** @param {any} e */
  push(e) {
    // A turn starts at a top-level init, the one rule the stdin rule reads too (claude-stdin.mjs, turnStart).
    if (turnStart(e) && typeof e.session_id === 'string') this.session = e.session_id;
    // A turn of the CLI’s own that can’t open while a Postbox turn holds the agent waits for that turn’s end, and what
    // it says waits with it (#2791).
    if (!this.waiting && turnStart(e) && !this.current && this.start() === 'busy') this.waiting = [];
    if (this.waiting) this.waiting.push(e);
    // Meanwhile a background subagent’s calls are still what its permission prompt is checked against, as between turns.
    if (this.waiting) callsBetween(this.live, e);
    if (!this.waiting) this.route(e);
    this.moved.read(e);
    this.nudges.read(e);
  }

  /**
   * The turn a top-level init starts. The next turn after a write is the written message’s (its init comes before its
   * replay, as recorded in delivery-routes’ scenarioa-prime runs); any other turn the CLI starts with no turn open is its
   * own: 'busy' while a Postbox turn still holds the agent (open).
   */
  start() {
    if (!this.writing) return this.outlived ? this.open() : undefined;
    this.current = this.writing;
    this.writing = null;
  }

  /** Gives the event to the turn that runs, in the stream’s order, a turn that waited too (resume). @param {any} e */
  route(e) {
    // A task belongs to the turn it started in, which hears its end, read in order so a task that starts and ends in a
    // turn that waited is let go (designs/architecture/background-processes.md, “A job’s end reaches the turn that
    // started it”).
    if (e?.type === 'system' && e.subtype === 'task_started' && typeof e.task_id === 'string' && this.current) this.owner.set(e.task_id, this.current.mapper);
    if (e?.type === 'system' && e.subtype === 'task_notification') this.ended(e);
    // The CLI echoes each message it takes (--replay-user-messages): the proof the turn’s message reached it, which marks
    // what the turn took as accepted (background-processes.md, “When a message counts as delivered”).
    // Each replay answers the oldest line still owed one, in the order they were written. The CLI replays lines of its
    // own too, a job’s report or a subagent’s hand-back, which answer none (#2785).
    const owed = isEcho(e) ? this.current?.owed.shift() : undefined;
    if (owed && this.current) {
      if (owed.own) this.current.accepted = true;
      this.current.ctx.live?.accepted?.(owed.entries);
    }
    if (this.current) this.current.mapper.push(e);
    else if (this.outlived) callsBetween(this.live, e);
  }

  /**
   * The Postbox turn that held the agent has ended: the turns the CLI started meanwhile open now, in order, each read as
   * it came and ended at its own result, before any message enters (admit), and then a close that waited for them.
   */
  resume() {
    const waiting = this.waiting;
    while (waiting?.length) {
      const [e] = waiting;
      if (turnStart(e) && !this.current && this.start() === 'busy') return; // another holds the agent: they wait on
      waiting.shift();
      this.route(e);
      this.endAt(e);
    }
    this.waiting = null;
    const closed = this.closedWith;
    this.closedWith = null;
    if (closed) this.close(closed.code, closed.stderr);
  }

  /**
   * A task ended, and its end goes to the turn that started it
   * (designs/architecture/background-processes.md, “A job’s end reaches the turn that started it”).
   * @param {any} e
   */
  ended(e) {
    const owner = this.owner.get(e.task_id);
    this.owner.delete(e.task_id);
    if (!owner) for (const m of this.earlier) m.push(e);
    else if (owner !== this.current?.mapper) owner.push(e);
    const owners = new Set(this.owner.values());
    this.earlier = this.earlier.filter((m) => owners.has(m));
  }

  /** A turn the CLI started itself, from its init, with a mapper of its own and its own Stop; 'busy' if it must wait. */
  open() {
    const opened = this.live.open();
    if (opened === 'busy') return 'busy';
    if (!opened) return;
    const mapper = mapperFor(opened.ctx, this.firstCtx.persona);
    const keep = () => (Array.isArray(opened.ctx.signal.reason?.keepJobs) ? opened.ctx.signal.reason.keepJobs : []);
    // Its Stop ends the process, so it can keep any job the process runs, an earlier turn’s too; kept ones are reported
    // on the first turn’s ctx.job, as the idle Stop reports them (outlive).
    const stop = stopOnAbort(opened.ctx.signal, () => this.stopKeeping(keep()));
    this.nudges.offer(opened.ctx);
    this.current = { ctx: opened.ctx, mapper, settle: opened.settle, stop, owed: [] }; // its prompt is the CLI’s own
  }

  /**
   * Writes `message` into the idle process as a turn of its own, if a process started for it now would be this one
   * (claude-admit.mjs). Returns what starts it, whose promise settles as deliver()’s does, at its turn’s result; or null,
   * and the message waits for the process to exit. @param {any} session @param {any} message @param {any} ctx
   */
  admit(session, message, ctx) {
    // A process that died has no stdin to write to, though it was never ended: `writable` covers both. A turn of the
    // CLI’s that waits to open (resume) comes first, as a report owed does below.
    if (this.current || this.writing || this.waiting || !this.outlived || this.live.retiring() || !this.child.stdin.writable) return null;
    // A report the CLI owes for an ended task comes first, as a turn of its own: written now, the message would be
    // credited with that turn’s init, and its own turn would open as one the CLI started (found in review of #2172).
    // Nor while a turn of the CLI’s own runs that no Postbox turn follows (live.open gave none): it would join that one.
    if (this.stdinRead.reporting()) return null;
    const now = admitted(this.started, this.session, session, message, ctx);
    if (!now) return null;
    const { prompt, guide } = now;
    return () =>
      new Promise((resolve, reject) => {
        const mapper = mapperFor(ctx);
        const stop = stopOnAbort(ctx.signal, () => this.stopWith(Array.isArray(ctx.signal.reason?.keepJobs) ? ctx.signal.reason.keepJobs : []));
        this.writing = {
          ctx,
          mapper,
          settle: (/** @type {any} */ err) => {
            if (err) return reject(err);
            if (!ctx.signal.aborted) saveGuideRevision(ctx, message);
            resolve({});
          },
          stop,
          written: true,
          owed: [{ own: true }],
        };
        this.stdinRead.wrote();
        this.nudges.offer(ctx);
        // Recorded, in UAT recording mode, once the write succeeded, as the first turn’s is (prompt-sent.mjs, #1528).
        this.child.stdin.write(userLine(prompt, { pictures: messageParts(message) }), recordOnceWritten(ctx, this.child, { guide, text: prompt }));
      });
  }

  /** @param {any} e */
  readEvent(e) {
    // A host’s runtime reads no owed reports (its stdin rule has no count), so this reads none there.
    const reporting = this.stdinRead.reporting?.();
    this.stdinRead(e);
    // A report owed, or given, between turns changes whether a message can enter (admit): the runtime reads it again.
    if (this.outlived && !this.current && this.stdinRead.reporting?.() !== reporting) this.live?.changed?.();
    if (!this.waiting) this.endAt(e);
  }

  /** A turn ends at its result, by these rules. @param {any} e */
  endAt(e) {
    if (e?.type !== 'result' || !this.current || !this.live) return;
    // Postbox is ending the process (Stop, the limit): a result it still sends doesn’t end its turn as done, and the
    // exit settles it, as a stopped turn settles on main.
    if (this.live.retiring()) return;
    // Nor does the result of a turn the CLI ran ahead of this one’s message (claude-stdin.mjs, holdStdin; #2787).
    if (byCli(e) && this.current.owed.some((l) => l.own)) return;
    // The first turn ends at its result only if the process runs on past it (stdin still open); once it has, every
    // turn the CLI starts ends at its own result, even after stdin has closed, since the CLI may start another.
    // A save narrowed its grant during this first turn, before it listed work, and asked nothing (narrow-save.mjs): it
    // doesn’t run on under the old grant. Stdin closes at this result, as on main, and the CLI finishes its work and exits.
    if (!this.outlived && !this.child.stdin.writableEnded && this.live.narrowed?.()) this.child.stdin.end();
    if (!this.outlived && this.child.stdin.writableEnded) return;
    const turn = this.current;
    this.current = null;
    if ([...this.owner.values()].includes(turn.mapper)) this.earlier.push(turn.mapper);
    if (!this.outlived) this.outlive();
    turn.stop?.off();
    this.forgotten ||= sessionTooLarge(turn.mapper.result, '');
    turn.settle(endAtResult(turn.ctx, turn.mapper, { written: turn.written === true, forgotten: this.forgotten }));
  }

  /** Ends the process keeping these jobs, and reports the kept ones with their groups. @param {any[]} keep */
  stopKeeping(keep) {
    return this.stopWith(keep).then((/** @type {any} */ r) => {
      for (const k of r.kept) this.firstCtx.job?.({ id: k.id, kept: true, pgid: k.pgid, groups: k.groups });
      return r;
    });
  }

  /** The first turn ended with its process running on: the runtime hears it, and how to reach the process with no turn. */
  outlive() {
    this.outlived = true;
    this.live.outlives();
    // Kept jobs are reported with their groups, as Stop of a turn reports them (run()), on the first turn’s ctx.job,
    // which is taken after its turn ends.
    const stop = (/** @type {any[]} */ keep) => this.stopKeeping(keep);
    this.live.control({
      stop,
      stopJob: (/** @type {any} */ job) => (this.closedWith ? Promise.resolve(null) : stopJobUnder(this.child, job, this.procs)),
      admit: (/** @type {any} */ session, /** @type {any} */ message, /** @type {any} */ ctx) => this.admit(session, message, ctx),
      // A turn of the CLI’s that waits to open (resume) reports too: a message refused meanwhile goes back to wait for it.
      reporting: () => this.stdinRead.reporting() || this.waiting !== null,
      resume: () => this.resume(),
    });
  }

  /**
   * The process closed. Before the first turn ended, the run’s own end takes it (false). After, a turn still open ends
   * with the exit’s classification, and the runtime hears the process is gone.
   * @param {number | null} code @param {string} stderr
   */
  close(code, stderr) {
    if (!this.outlived) return false;
    // A turn of the CLI’s that waits to open is read first, and the process’s record stays until then (resume).
    if (this.waiting) {
      this.closedWith = { code, stderr };
      return true;
    }
    // A message written that the CLI never started: its turn fails, and what it took reopens (turnFailed).
    const written = this.writing;
    this.writing = null;
    if (written) {
      written.stop.off();
      // Never taken: its turn ends as a stop does, quietly, and what it took goes back to the inbox (turn-run.mjs).
      written.settle(notTaken());
    }
    const turn = this.current;
    this.current = null;
    const gone = () => this.live.exited();
    if (!turn) gone();
    else
      turn.stop.settle(() => {
        turn.stop.off();
        // A written message whose turn began but that the CLI never replayed didn’t reach it either: it goes back too,
        // not as a resend. One it replayed was taken: its turn settles as any turn whose process exits before its result,
        // failing for the person to Retry, and only one lost to the network reopens once as a resend (turnFailed).
        turn.settle(turn.written && !turn.accepted ? notTaken() : exitFailure(turn.mapper, code, stderr, this.child.signalCode));
        gone();
      });
    return true;
  }
}

/**
 * A Stop of a process that has closed, while a turn of the CLI’s waits to be read (resume): its record stays until
 * then, but its group ID may name another process by now, so nothing is signaled (found in review of #2837).
 */
const gone = Promise.resolve({ kept: [], gone: Promise.resolve() });

/**
 * The process’s turns, as LiveTurns routes them.
 * @param {ConstructorParameters<typeof LiveTurns>[0]} first @param {ConstructorParameters<typeof LiveTurns>[1]} process
 */
export const liveTurns = (first, process) => new LiveTurns(first, process);
