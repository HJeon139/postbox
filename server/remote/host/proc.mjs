// What the host says about a process, so the daemon signals a turn’s process group only while it’s still the runner
// runner.json describes: its PID alive, and its boot ID and start time unchanged (designs/architecture/remote-hosts.md,
// “The daemon”). On Linux these come from /proc; on macOS, where the tests run the host code, from
// `sysctl kern.bootsessionuuid` and `ps -o lstart=`, in other units, so each is compared only with a value read the
// same way on the same machine.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const BOOT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** proc_pid_stat(5) numbers fields from 1; the text after comm’s closing paren starts at field 3, the state. */
const PPID_FIELD = 4;
const PGID_FIELD = 5;
const START_FIELD = 22;
const AFTER_COMM = 3;

/**
 * @typedef {{ readFile?: (path: string, enc: 'utf8') => string, run?: (file: string, args: string[]) => string,
 *   platform?: string, kill?: (pid: number, signal: 0) => unknown }} ProcOpts
 *   run: runs a program and returns its stdout (macOS only); kill: process.kill, to see whether a PID is alive.
 */

/** @param {string} file @param {string[]} args */
export const runProgram = (file, args) =>
  execFileSync(file, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });

/** This boot’s ID, a lowercase UUID, or null where the host doesn’t give one: not a reboot, but can’t tell (#1606). @param {ProcOpts} [opts] */
export function bootId({ readFile = readFileSync, run = runProgram, platform = process.platform } = {}) {
  try {
    const id = (platform === 'darwin' ? run('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid']) : readFile('/proc/sys/kernel/random/boot_id', 'utf8'))
      .trim()
      .toLowerCase();
    return BOOT_ID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * The fields of a /proc/<pid>/stat line Stop needs: ppid (field 4), pgid (field 5) and the start time (field 22), or
 * null. The command name, field 2, is in parentheses and may itself contain spaces and parentheses, so the fields are
 * counted from its last closing paren, never by splitting the whole line.
 * @param {string} text @returns {{ pid: number, ppid: number, pgid: number, startTime: number } | null}
 */
export function parseStat(text) {
  const close = text.lastIndexOf(')');
  if (close === -1) return null;
  const rest = text
    .slice(close + 1)
    .trim()
    .split(/\s+/);
  const num = (field) => {
    const v = rest[field - AFTER_COMM];
    if (v === undefined || !/^\d{1,16}$/.test(v)) return null;
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : null;
  };
  const pid = /^\s*(\d{1,10})\s/.exec(text)?.[1];
  const [ppid, pgid, start] = [num(PPID_FIELD), num(PGID_FIELD), num(START_FIELD)];
  if (pid === undefined || ppid === null || pgid === null || start === null) return null;
  return { pid: Number(pid), ppid, pgid, startTime: start };
}

/** Field 22 of a /proc/<pid>/stat line, the start time, or null. @param {string} text */
export const parseStartTime = (text) => parseStat(text)?.startTime ?? null;

/** When a process started, as an integer that stays the same for its life, or null if there’s no such process. @param {number} pid @param {ProcOpts} [opts] */
export function startTime(pid, { readFile = readFileSync, run = runProgram, platform = process.platform } = {}) {
  if (!Number.isSafeInteger(pid) || pid < 1) return null;
  try {
    if (platform !== 'darwin') return parseStartTime(readFile(`/proc/${pid}/stat`, 'utf8'));
    // “Fri Oct 23 19:36:46 2026”, in UTC since runProgram sets TZ.
    const at = Date.parse(`${run('/bin/ps', ['-o', 'lstart=', '-p', String(pid)]).trim()} UTC`);
    return Number.isSafeInteger(at) && at >= 0 ? at / 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Whether runner.json’s process is still running: true while its PID is alive (and ours to signal), and this boot and
 * its start time are the recorded ones; false once one of those shows it isn’t; null when its PID is alive but the
 * boot ID or its start time can’t be read, as with /proc hidden, so it can’t be told (#1606). Each caller decides what
 * null means there: never that the process is gone, nor that it’s the runner.
 * @param {{ pid: number, bootId: string, startTime: number }} record @param {ProcOpts} [opts] @returns {boolean | null}
 */
export function sameProcess(record, opts = {}) {
  const { kill = process.kill } = opts;
  if (!record || !Number.isSafeInteger(record.pid) || record.pid < 2) return false;
  try {
    kill(record.pid, 0);
  } catch {
    // ESRCH: gone. EPERM: alive, but another user’s, so not a runner of ours.
    return false;
  }
  const boot = bootId(opts);
  if (boot === null) return null;
  if (boot !== record.bootId) return false;
  const start = startTime(record.pid, opts);
  if (start === null) return null;
  return start === record.startTime && !zombie(record.pid, opts);
}

/**
 * Whether a process has exited and waits only to be reaped (state Z, or X once it’s being reaped): signal 0 still reaches
 * it and its start time still reads, but it runs nothing. A container whose PID 1 doesn’t reap leaves a killed daemon
 * like this for good, and counting it as alive would stop a new one from ever starting. False when it can’t tell.
 * @param {number} pid @param {ProcOpts} [opts]
 */
export function zombie(pid, { readFile = readFileSync, run = runProgram, platform = process.platform } = {}) {
  try {
    if (platform !== 'darwin') {
      const text = readFile(`/proc/${pid}/stat`, 'utf8');
      const state = text
        .slice(text.lastIndexOf(')') + 1)
        .trim()
        .split(/\s+/)[0];
      return state === 'Z' || state === 'X';
    }
    return /^[ZX]/.test(run('/bin/ps', ['-o', 'state=', '-p', String(pid)]).trim());
  } catch {
    return false;
  }
}

// ── The start lock’s owner ──
//
// A start lock’s or a break lock’s owner record: held while its owner is the same process (sameProcess) or can’t be
// told from it, or, for a record of a process ID alone, while that process is alive, whatever its age
// (designs/architecture/remote-hosts.md, “Locks on the host”).

/** The owner record’s name in the start lock’s folder. */
export const LOCK_OWNER = 'owner';

/**
 * A start lock owner record’s text, parsed: the whole record, the PID alone, or null for text that isn’t a record,
 * which is a dead owner’s (it’s renamed in whole, so it isn’t one being written).
 * @param {string} text @returns {{ pid: number, bootId?: string, startTime?: number } | null}
 */
export function parseLockOwner(text) {
  try {
    const r = JSON.parse(text);
    if (!r || !Number.isSafeInteger(r.pid) || r.pid < 2) return null;
    if (typeof r.bootId === 'string' && Number.isSafeInteger(r.startTime)) return { pid: r.pid, bootId: r.bootId, startTime: r.startTime };
    if (r.bootId === undefined && r.startTime === undefined) return { pid: r.pid };
  } catch {}
  return null;
}

/**
 * Whether a start lock’s owner is still running: sameProcess for a whole record, null included, an alive PID for a PID
 * alone.
 * @param {{ pid: number, bootId?: string, startTime?: number } | null} owner
 * @param {{ sameProcess?: (r: { pid: number, bootId: string, startTime: number }) => boolean | null | Promise<boolean | null>, kill?: (pid: number, signal: 0) => unknown }} [o]
 * @returns {boolean | null | Promise<boolean | null>}
 */
export function lockOwnerLive(owner, { sameProcess: same = sameProcess, kill = process.kill } = {}) {
  if (!owner) return false;
  if (owner.bootId !== undefined && owner.startTime !== undefined) return same({ pid: owner.pid, bootId: owner.bootId, startTime: owner.startTime });
  try {
    kill(owner.pid, 0);
    return true;
  } catch {
    return false;
  }
}

// ── A turn’s tool shells ──
//
// Claude Code runs each Bash call in a session of its own, outside the turn’s group (server/adapters/process-group.mjs
// has the record; its shellGroups is what this mirrors). A group is recorded while its parent lives, since once the CLI
// dies it’s a child of PID 1, and signaled only while a recorded member is still the same process in it: otherwise its
// ID may now be another process’s.

/** @typedef {{ pid: number, ppid: number, pgid: number, startTime: number }} ProcEntry */
/** @typedef {{ pgid: number, members: { pid: number, startTime: number }[] }} ToolGroup */

/**
 * Every process this host lets us see: /proc/<pid>/stat on Linux, `ps -A -o pid=,ppid=,pgid=,lstart=` on macOS (start
 * times in the same units startTime gives there). Null if the list can’t be read, or lacks `self`, the process reading
 * it: that list isn’t this host’s, such as an empty filesystem over /proc, and would read every job as ended (#1606).
 * @param {ProcOpts & { readdir?: (path: string) => string[], self?: number }} [opts] @returns {ProcEntry[] | null}
 */
export function listProcesses({ readFile = readFileSync, readdir = readdirSync, run = runProgram, platform = process.platform, self = process.pid } = {}) {
  try {
    const out = platform === 'darwin' ? parsePs(run('/bin/ps', ['-A', '-o', 'pid=,ppid=,pgid=,lstart='])) : readProc(readdir, readFile);
    return out.some((p) => p.pid === self) ? out : null;
  } catch {
    return null;
  }
}

/** The processes /proc lists. @param {(path: string) => string[]} readdir @param {(path: string, enc: 'utf8') => string} readFile @returns {ProcEntry[]} */
function readProc(readdir, readFile) {
  /** @type {ProcEntry[]} */
  const out = [];
  for (const name of readdir('/proc')) {
    if (!/^\d{1,10}$/.test(name)) continue;
    let text;
    try {
      text = readFile(`/proc/${name}/stat`, 'utf8');
    } catch {
      continue; // it exited between the listing and the read
    }
    const e = parseStat(text);
    if (e && String(e.pid) === name) out.push(e);
  }
  return out;
}

/** `ps -A -o pid=,ppid=,pgid=,lstart=` output, with lstart (“Fri Oct 23 19:36:46 2026”, UTC) in seconds. @param {string} text */
export function parsePs(text) {
  /** @type {ProcEntry[]} */
  const out = [];
  for (const line of String(text).split('\n')) {
    const m = /^\s*(\d{1,10})\s+(\d{1,10})\s+(\d{1,10})\s+(\S.*\S)\s*$/.exec(line);
    if (!m) continue;
    const at = Date.parse(`${m[4]} UTC`);
    if (Number.isSafeInteger(at) && at >= 0) out.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), startTime: at / 1000 });
  }
  return out;
}

/**
 * The tool shells’ groups under a turn’s process group, found transitively: a process whose parent is in the turn’s
 * group or a group found so far, and that leads its own group. Each with its members as they are now. Null if the
 * processes can’t be listed.
 * @param {number} pgid  the turn’s group, the runner’s PID @param {{ list?: () => ProcEntry[] | null }} [opts]
 * @returns {ToolGroup[] | null}
 */
export function toolGroups(pgid, { list = listProcesses } = {}) {
  const procs = list();
  if (!procs) return null;
  /** @type {Map<number, ProcEntry[]>} */
  const byGroup = new Map();
  for (const p of procs) byGroup.set(p.pgid, [...(byGroup.get(p.pgid) ?? []), p]);
  const under = new Set((byGroup.get(pgid) ?? []).map((p) => p.pid));
  /** @type {Map<number, ToolGroup>} */
  const found = new Map();
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of procs) {
      if (p.pid !== p.pgid || p.pgid === pgid || found.has(p.pgid) || !under.has(p.ppid)) continue;
      const members = byGroup.get(p.pgid) ?? [];
      found.set(p.pgid, { pgid: p.pgid, members: members.map((m) => ({ pid: m.pid, startTime: m.startTime })) });
      for (const m of members) under.add(m.pid);
      grew = true;
    }
  }
  return [...found.values()];
}

/**
 * Of recorded tool groups, the ones still there: a recorded member is alive, with its start time, in that group.
 * @param {ToolGroup[]} groups @param {{ list?: () => ProcEntry[] | null }} [opts] @returns {ToolGroup[]}
 */
export function liveGroups(groups, { list = listProcesses } = {}) {
  if (!groups.length) return [];
  const procs = list();
  if (!procs) return [];
  const now = new Map(procs.map((p) => [p.pid, p]));
  return groups.filter((g) =>
    g.members.some((m) => {
      const p = now.get(m.pid);
      return p !== undefined && p.startTime === m.startTime && p.pgid === g.pgid;
    }),
  );
}
