// How a CLI turn’s processes are stopped (#126): each turn’s CLI starts in its own process group (detached: true).
// Stop sends SIGINT to the group, then after the grace period SIGKILL to what’s left of it and to every tool shell’s
// group but a kept job’s; to keep a job, the CLI gets SIGKILL at once, unless the processes can’t be listed: then
// it keeps none, and the CLI gets SIGINT as at any Stop (stopTurn).

import { execFile } from 'node:child_process';
import { signalGroupId } from '../../shared/signal-group.mjs';
import { shellsOf } from './job-shells.mjs';

/** Stop’s grace period between SIGINT and SIGKILL. */
export const GRACE_MS = 3000;

/**
 * How long Stop on a remote turn waits for its host to say the turn ended (#2081): past the daemon’s own grace between
 * SIGINT and SIGKILL (STOP_GRACE_MS, 10 s), with time for its answer to come back.
 */
export const REMOTE_STOP_MS = 20_000;

/**
 * @typedef {{ pid: number, ppid: number, pgid: number, command: string, leads?: boolean }} Proc  leads: it leads a session (setsid)
 * @typedef {(pid: number, signal: NodeJS.Signals | 0) => any} KillFn
 */

/** Parses `ps -o pid=,ppid=,pgid=,command=` output, or with `stat=` before the command. @param {string} text @param {boolean} [stat] */
export function parsePs(text, stat = false) {
  /** @type {Proc[]} */
  const out = [];
  for (const line of String(text).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s(.*)$/.exec(line);
    if (!m) continue;
    // ps pads STAT to four characters, on Linux and macOS alike: the command starts after all of it (#1606).
    const [, state, command] = (stat && /^\s*(\S+)\s+(.*)$/.exec(m[4])) || [null, null, m[4]];
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), command, ...(state && { leads: state.includes('s') }) });
  }
  return out;
}

/**
 * Every process on this computer, from ps (an argument array, no shell), or [] if ps can’t run.
 * @returns {Promise<Proc[]>}
 */
export function listProcesses() {
  const failed = (e) => {
    // Without ps, Stop still signals the CLI’s group, but can’t reach the tool shells it started: say why, once.
    if (!psFailed) console.error(`Postbox couldn’t list processes with ps, so Stop can’t reach an agent’s tool shells: ${e.message}`);
    psFailed = true;
    return [];
  };
  return new Promise((resolve) => {
    try {
      execFile('ps', ['axww', '-o', 'pid=,ppid=,pgid=,stat=,command='], { timeout: 2000, maxBuffer: 16 * 1024 * 1024 }, (err, out) =>
        resolve(err ? failed(err) : parsePs(String(out), true)),
      );
    } catch (e) {
      resolve(failed(e));
    }
  });
}
let psFailed = false;

/** The processes listed now, or null if they can’t be told: a real list is never empty, since ps lists itself (#1606). */
async function processesNow(list) {
  const procs = await list().catch(() => []);
  return procs.length ? procs : null;
}

// Claude Code runs each Bash call in a session of its own (setsid), so its tool shells aren’t in the CLI’s group.
// Recorded with ps on claude 2.1.296: on SIGINT the CLI stops its tool shells itself, then exits; SIGKILL to the
// CLI leaves them running with ppid 1, and a background job keeps writing to its output file.
/** The tool shells under a CLI’s process group: processes started by one in the group, each leading a group of its own. */
export function shellGroups(procs, pgid) {
  const members = new Set(procs.filter((p) => p.pgid === pgid).map((p) => p.pid));
  return procs.filter((p) => members.has(p.ppid) && p.pgid === p.pid && p.pgid !== pgid);
}

/**
 * Signals a process group; a child without a pid (a test’s fake) gets the signal itself. A remote child (#120,
 * server/remote/process.mjs) always does: it has no process here, and its kill sends the daemon’s `stop`.
 */
export function signalGroup(child, signal, kill = process.kill) {
  if (child?.remote) return remoteKill(child, signal);
  try {
    if (signalGroupId(child?.pid, signal, kill)) return true;
  } catch {
    // The group is gone already: signal the child itself, which says whether it’s still there.
  }
  try {
    return child?.kill?.(signal) ?? false;
  } catch {
    return false;
  }
}

/** Signals a group by its id; false if it’s gone, or if the id (read from ps) can’t be a child’s group (#2036). */
export function signalPgid(pgid, signal, kill = process.kill) {
  try {
    return signalGroupId(pgid, signal, kill);
  } catch {
    return false;
  }
}

/**
 * A kept job’s process group, with its leader’s command line when it was kept: a later check that the group is still
 * the job’s compares that, not the job’s command, which may not match it (#164).
 * @typedef {{ pgid: number, command: string }} KeptGroup
 */

/**
 * Stops one turn’s CLI and everything it started, keeping the background jobs in `keep`
 * (designs/architecture/background-processes.md, “Keeping a job”). Resolves once the signals are sent, with the jobs
 * it kept and `gone`, which resolves once the CLI’s whole group has exited, or 5 s after the grace period (unkilled).
 * @param {any} child  the CLI, as spawned (detached)
 * @param {{ keep?: { id: string, command: string }[], exited: Promise<any>, graceMs?: number, pollMs?: number, kill?: KillFn,
 *           list?: () => Promise<Proc[]>, find?: typeof shellsOf, unkilled?: () => void, remoteMs?: number, unreached?: () => void }} opts
 *   exited: resolves when the spawned process has exited; unkilled: called when it gives up on a group that outlived
 *   SIGKILL, which may still be working; remoteMs and unreached: a remote turn’s deadline, and what hears it passed (stopRemote)
 * @returns {Promise<{ kept: { id: string, pgid: number, groups: KeptGroup[] }[], gone: Promise<void> }>}
 */
export async function stopTurn(
  child,
  { keep = [], exited, graceMs = GRACE_MS, pollMs = 100, kill = process.kill, list = listProcesses, find = shellsOf, unkilled, ...o },
) {
  if (child?.remote) return stopRemote(child, o);
  const pid = child?.pid;
  const procs = pid ? await processesNow(list) : [];
  const shells = procs ? shellGroups(procs, pid) : [];
  /** @type {{ id: string, pgid: number, groups: KeptGroup[] }[]} */
  const kept = [];
  // Without a list no shell can be told to be a job’s, and SIGKILL would leave them all running unseen: keep none, and
  // send SIGINT. That the CLI then stops its tool shells is recorded for Claude Code only (above), not for Codex.
  if (keep.length && procs) {
    const { found, others: unmatched } = find(shells, keep);
    /** @param {Proc} s @returns {KeptGroup} */
    const group = (s) => ({ pgid: s.pgid, command: s.command });
    const rest = unmatched.map(group);
    for (const f of found) {
      if (f.shell) kept.push({ id: f.id, pgid: f.shell.pgid, groups: [group(f.shell)] });
      else if (rest.length) kept.push({ id: f.id, pgid: rest[0].pgid, groups: rest });
    }
    signalGroup(child, 'SIGKILL', kill);
    // The other tool shells are the turn’s foreground calls, once every job is found; otherwise they may be a job.
    if (found.every((f) => f.shell)) for (const s of rest) signalPgid(s.pgid, 'SIGKILL', kill);
  } else signalGroup(child, 'SIGINT', kill);
  const others = shells.filter((s) => !kept.some((k) => k.groups.some((g) => g.pgid === s.pgid)));
  // A fake child in a test has no pid: it’s gone when it has exited.
  if (!pid) return { kept, gone: exited.then(() => {}) };
  // Its timers hold Postbox open until the group is gone, at most graceMs + 5 s: a stop in progress should finish.
  const gone = new Promise((resolve) => {
    let leaderExited = false;
    const finish = () => {
      clearTimeout(timer);
      clearTimeout(late);
      clearInterval(watch);
      for (const s of others) signalPgid(s.pgid, 'SIGKILL', kill);
      resolve(undefined);
    };
    // The grace period is over: SIGKILL to whatever is left of the group and its tool shells. A group can’t lose its id
    // to another while any process is in it, so this reaches only the turn’s own.
    const timer = setTimeout(() => {
      signalGroup(child, 'SIGKILL', kill);
      for (const s of others) signalPgid(s.pgid, 'SIGKILL', kill);
    }, graceMs);
    // A group that outlives SIGKILL (a process stuck in the kernel) can’t hold the session forever: say so, and go on.
    const late = setTimeout(() => {
      console.error(`Postbox stopped a turn, but process group ${pid} is still there ${Math.round((graceMs + 5000) / 1000)} s later.`);
      // Its turn ends all the same, but not as one whose processes are known gone: a run clock voids its run.
      unkilled?.();
      finish();
    }, graceMs + 5000);
    // The whole group, not only the spawned process: a shim can exit on SIGINT while the CLI under it runs on (#126).
    const watch = setInterval(() => {
      if (leaderExited && !groupAlive(pid, kill)) finish();
    }, pollMs);
    exited.then(() => {
      leaderExited = true;
      if (!groupAlive(pid, kill)) finish();
    });
  });
  return { kept, gone };
}

/**
 * A CLI turn’s Stop (#126). When the turn is aborted, `start` stops it (stopTurn), and `settle` ends the turn once the
 * CLI’s whole group has exited, so the session’s next turn never runs beside it. A turn that wasn’t stopped ends at once.
 * `now` stops it without an abort; `off` stops listening once the turn has ended on its own. A stop that fails ends
 * the turn too, and says why: the session is never left stopping.
 * @param {AbortSignal} signal
 * @param {() => Promise<{ gone: Promise<void> }>} start
 * @returns {{ now: () => void, settle: (end: () => void) => void, off: () => void }}
 */
export function stopOnAbort(signal, start) {
  /** @type {Promise<{ gone: Promise<void> }> | null} */
  let stopping = null;
  const onAbort = () => {
    // Handled as the stop starts, not when the CLI closes: a rejection left unhandled until then would bring Postbox down.
    stopping ??= start().catch((e) => {
      console.error(`Postbox couldn’t stop a turn’s processes, so it ended the turn anyway: ${e?.message ?? e}`);
      return { gone: Promise.resolve() };
    });
  };
  if (signal.aborted) onAbort();
  else signal.addEventListener('abort', onAbort, { once: true });
  return {
    now: onAbort,
    settle: (end) => (stopping === null ? end() : void stopping.then((r) => r.gone).then(end)),
    off: () => signal.removeEventListener('abort', onAbort),
  };
}

/**
 * Stops one background job by its tool shell, found under a CLI that’s still running. Resolves to the job’s group, or
 * null if no shell runs its command. For a remote child it’s false, at once: a job’s own Stop isn’t offered for a turn
 * on a host (#120, designs/architecture/remote-hosts.md, “A background job’s own Stop”), and like null it’s falsy, so a
 * caller that only checks for a group still refuses.
 * @param {any} child @param {{ id?: string, command: string }} job
 * @param {{ kill?: KillFn, list?: () => Promise<Proc[]>, find?: typeof shellsOf, graceMs?: number, jobs?: { id: string, command: string }[] }} [opts]
 *   jobs: every job the CLI has running, so another’s shell is never taken as this one’s, nor one either may run
 */
export async function stopJobUnder(child, job, { kill = process.kill, list = listProcesses, find = shellsOf, graceMs = GRACE_MS, jobs = [] } = {}) {
  if (child?.remote) return false;
  if (!child?.pid) return null;
  const procs = await processesNow(list);
  if (!procs) return null;
  const others = jobs.filter((j) => j.id !== job.id);
  const groups = shellGroups(procs, child.pid);
  const { shell } = find(groups, [{ id: '', command: job.command }, ...others]).found[0];
  if (!shell) return null;
  // A shell another running job would be found in alone, as with two of the same command, can’t be told to be this one’s.
  if (others.some((j) => find(groups, [j]).found[0].shell?.pgid === shell.pgid)) return null;
  stopPgid(shell.pgid, { kill, graceMs });
  return shell.pgid;
}

/**
 * Stop for a turn on a remote host (#120): the child’s kill sends the daemon’s `stop`, and `gone` resolves when the
 * daemon reports the turn ended, or after remoteMs, when `unreached` hears it. It never uses the local kill or ps, since
 * a host’s process ID means nothing here (designs/architecture/remote-hosts.md, “The adapters stay; only the process
 * moves”), and keeps no job (the same doc, “Stop sends SIGINT”).
 * @param {any} child @param {{ remoteMs?: number, unreached?: () => void }} [o]
 * @returns {Promise<{ kept: { id: string, pgid: number, groups: KeptGroup[] }[], gone: Promise<void> }>}
 */
async function stopRemote(child, { remoteMs = REMOTE_STOP_MS, unreached } = {}) {
  const gone = new Promise((resolve) => {
    if (child.ended || child.exitCode != null || child.signalCode != null) return resolve(undefined);
    const ended = () => {
      clearTimeout(timer);
      resolve(undefined);
    };
    // A host that hasn’t answered may never have had the stop, and its process may still run there, holding what it
    // held, such as a Codex thread (#2081): send it again, and end the turn rather than hold it for good. The child
    // also sends it again at each welcome.
    const timer = setTimeout(() => {
      child.stopAgain?.();
      unreached?.();
      resolve(undefined);
    }, remoteMs);
    // Unlike a local stop’s, it doesn’t hold Postbox open: the runtime keeps a stop that waits on a host across a restart (askStop).
    timer.unref?.();
    child.once('exit', ended);
    child.once('close', ended);
  });
  remoteKill(child, 'SIGINT');
  return { kept: [], gone };
}

/** A remote child’s kill, which never throws here: a stop that couldn’t be sent is the connection’s to report. */
function remoteKill(child, signal) {
  try {
    return child.kill(signal) ?? false;
  } catch {
    return false;
  }
}

/** SIGINT to a group, then SIGKILL if it’s still there after the grace period. */
export function stopPgid(pgid, { kill = process.kill, graceMs = GRACE_MS } = {}) {
  if (!signalPgid(pgid, 'SIGINT', kill)) return false;
  const timer = setTimeout(() => signalPgid(pgid, 'SIGKILL', kill), graceMs);
  timer.unref?.();
  return true;
}

/** Whether any process in a group is still running. */
export function groupAlive(pgid, kill = process.kill) {
  return signalPgid(pgid, 0, kill);
}
