// createDaemon (daemon.mjs’s header, #120): the daemon’s options and state, its cleanup and broker, and what the
// `host serve` program and the tests drive it with. Its functions are in the daemon-*.mjs modules, each taking the
// state (`d`) first.

import { spawn as nodeSpawn } from 'node:child_process';
import { HOST_DEFAULTS, hostPaths } from '../../../shared/remote-protocol.mjs';
import { createBroker } from './broker.mjs';
import { createCleanup, SWEEP_MS } from './cleanup.mjs';
import { acceptSocket, connectStreams } from './daemon-conn.mjs';
import { POLL_MS, REMOVE_WAIT_MS, RUNNER_START_MS, STOP_GRACE_MS } from './daemon-constants.mjs';
import { ensureToken } from './daemon-files.mjs';
import { attached, fail, toPostbox } from './daemon-reply.mjs';
import { armSweep, checkIdle, scan } from './daemon-scan.mjs';
import { stopTurn } from './daemon-stop.mjs';
import { defaultWriteRunner, writeHeld } from './daemon-write.mjs';
import { probeLoginPath as defaultProbeLoginPath } from './login-path.mjs';
import { hostVersion } from './paths.mjs';
import * as procFacts from './proc.mjs';
import { groupsLeft, jobGroups } from './proc-jobs.mjs';
import { findPrograms as defaultFindPrograms } from './programs.mjs';
import { closeRelays, connectSocket, RELAY_CHECK_MS, RELAY_WELCOME_MS } from './relay.mjs';
import { ownTurns } from './relay-turns.mjs';
import { askRunner as defaultAskRunner, launchRunner as defaultLaunchRunner, logindFacts } from './runner-client.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').DaemonOpts} DaemonOpts */

const defaultProc = { ...procFacts, groupsLeft, jobGroups };

/**
 * The daemon, driven by connections. Everything outside the process is injected, so tests run it in-process with
 * PassThrough streams and a temp home.
 * @param {DaemonOpts} opts
 *   logind: runner.mjs’s logindFacts, asked at each hello for the lingering warning and passed to launchRunner.
 *   uid: this user’s, which the token file must be owned by (-1 where there are no user IDs). onRemoved: `remove` has
 *   deleted ~/.postbox-remote and said `removed`, so the daemon exits. env: the daemon’s environment, which each runner
 *   inherits (read at each start, for KIRO_HOME). mono: a monotonic clock, which setting the time doesn’t move, for how
 *   long a runner has been silent (daemon-running.mjs); now is the wall clock, for everything else. connectRelay: opens
 *   a relay’s connection to an older version’s socket (relay.mjs, #759); relayCheckMs: how often a relay looks whether
 *   its turns still run; relayWelcomeMs: how long the older daemon has to welcome one.
 * lint-allow comment-length: createDaemon’s options, one note of interface for each its name can’t explain.
 */
export function createDaemon(opts) {
  const { broker, shim, ...o } = withDefaults(opts);
  /** @type {Daemon} */
  const d = {
    ...o,
    p: hostPaths(o.home, o.version),
    settings: { ...HOST_DEFAULTS },
    programs: null,
    loginPath: null,
    loginProbe: null,
    reprobed: null,
    conns: new Set(),
    driver: null,
    ids: 0,
    acked: new Map(),
    dead: new Set(),
    silentSince: new Map(),
    looks: 0,
    answeredLook: new Map(),
    killTimers: new Map(),
    shells: new Map(),
    stoppedFirst: new Set(),
    starting: new Map(),
    problems: new Map(),
    idleTimer: null,
    lastActive: o.now(),
    closed: false,
    removing: false,
    sweepTimer: null,
    checks: Promise.resolve(),
    checking: new Set(),
    signIns: new Map(),
    placed: new Map(),
    cleanup: /** @type {any} */ (null),
    brk: /** @type {any} */ (null),
    shimSeam: undefined,
    relays: new Set(),
    relayed: new Map(),
  };
  d.cleanup = daemonCleanup(d);
  d.brk = broker ?? daemonBroker(d);
  d.shimSeam = shim ?? d.brk.shim;
  return daemonApi(d);
}

/** createDaemon’s options, with their defaults. @param {DaemonOpts} opts */
function withDefaults({
  home,
  version = hostVersion(),
  now = Date.now,
  mono = () => performance.now(),
  timers = { setTimeout: (fn, ms) => setTimeout(fn, ms).unref(), clearTimeout: (t) => clearTimeout(t) },
  spawn = nodeSpawn,
  logind = logindFacts,
  launchRunner = defaultLaunchRunner,
  askRunner = defaultAskRunner,
  proc = defaultProc,
  writeRunner = defaultWriteRunner,
  findPrograms = (o) => defaultFindPrograms(o),
  probeLoginPath = () => defaultProbeLoginPath(),
  kill = (pid, signal) => process.kill(pid, signal),
  log = (line) => process.stderr.write(`${new Date().toISOString()} ${line}\n`),
  onIdle = () => {},
  onRemoved = onIdle,
  pollMs = POLL_MS,
  stopGraceMs = STOP_GRACE_MS,
  removeWaitMs = REMOVE_WAIT_MS,
  runnerStartMs = RUNNER_START_MS,
  sweepMs = SWEEP_MS,
  broker,
  shim,
  uid = process.getuid ? process.getuid() : -1,
  env = process.env,
  connectRelay = connectSocket,
  relayCheckMs = RELAY_CHECK_MS,
  relayWelcomeMs = RELAY_WELCOME_MS,
}) {
  return {
    home,
    version,
    now,
    mono,
    timers,
    spawn,
    logind,
    launchRunner,
    askRunner,
    proc,
    writeRunner,
    findPrograms,
    probeLoginPath,
    kill,
    log,
    onIdle,
    onRemoved,
    pollMs,
    stopGraceMs,
    removeWaitMs,
    runnerStartMs,
    sweepMs,
    broker,
    shim,
    uid,
    env,
    connectRelay,
    relayCheckMs,
    relayWelcomeMs,
  };
}

/** The daemon’s cleanup.mjs: the cap stops a turn as Stop does, and tells the driving Postbox. @param {Daemon} d */
function daemonCleanup(d) {
  return createCleanup({
    home: d.home,
    version: d.version,
    paths: d.p,
    now: d.now,
    log: d.log,
    settings: () => ({ logRetention: d.settings.logRetention, logMaxBytes: d.settings.logMaxBytes }),
    sameProcess: (r) => d.proc.sameProcess(/** @type {any} */ (r)),
    stopTurn: (turn) => stopTurn(d, turn),
    onCap(turn, text) {
      d.problems.set('log-cap', text);
      if (d.driver && !d.driver.closed) fail(d.driver, 'internal', text, undefined, turn);
    },
  });
}

/**
 * Whether the driving Postbox said it takes a reply’s pictures (`features`, #2581): undefined while its features
 * aren’t known yet (daemon-hello.mjs, featuresKnown), false with none attached. @param {Daemon} d
 */
function driverImages(d) {
  if (!attached(d)) return false;
  if (!d.driver?.featuresKnown) return undefined;
  return d.driver.images === true;
}

/** The daemon’s broker.mjs, serving shims and Codex approvals. @param {Daemon} d */
function daemonBroker(d) {
  return createBroker({
    paths: d.p,
    now: d.now,
    timers: d.timers,
    log: d.log,
    settings: () => d.settings,
    toPostbox: (type, body) => toPostbox(d, type, body),
    attached: () => attached(d),
    driverInstance: () => (attached(d) ? (d.driver?.instance ?? null) : null),
    driverImages: () => driverImages(d),
    interrupted: (turn) => d.dead.has(turn),
    writeStdin: (turn, line) => writeHeld(d, turn, line),
    // The laptop normally stops the remote app-server after it reads turn/completed (server/adapters/codex.mjs).
    // The host sees the same record directly, so it closes a completed Codex process even if the laptop's reader stalls.
    codexCompleted: (turn) => void stopTurn(d, turn),
    codexPollMs: d.pollMs,
  });
}

/** What the `host serve` program and the tests drive the daemon with. @param {Daemon} d */
function daemonApi(d) {
  return {
    paths: d.p,
    /** Makes the token if it’s missing and arms the idle exit; call once, before any connection. */
    start: () => startDaemon(d),
    scan: () => scan(d),
    /** How far Postbox has applied each turn’s out.jsonl, in this daemon’s life; `.ack` keeps it on disk. */
    acked: d.acked,
    /** Turns whose runner is silent while its process runs, and since when (daemon-running.mjs), in this daemon’s life. */
    silentSince: d.silentSince,
    cleanup: d.cleanup,
    /** A Postbox channel over a pair of streams, such as an ssh child’s, or PassThroughs in a test. @param {Parameters<typeof connectStreams>[1]} io */
    connect: (io) => connectStreams(d, io),
    /** A connection to the daemon’s socket: a relayed Postbox, or a turn’s shim, by its first line. @param {import('node:net').Socket} socket */
    accept: (socket) => acceptSocket(d, socket),
    /** Sends a message to the driving Postbox, if one is attached (the broker’s queue). Returns whether it went. */
    toPostbox: (/** @type {string} */ type, /** @type {Record<string, unknown>} */ body) => toPostbox(d, type, body),
    /** The broker serving shims and Codex approvals. */
    broker: d.brk,
    get settings() {
      return d.settings;
    },
    /** Stops followers and timers; the connections stay as they are. */
    close: () => closeDaemon(d),
  };
}

/** @param {Daemon} d */
async function startDaemon(d) {
  ensureToken({ p: d.p, uid: d.uid, log: d.log });
  await d.cleanup.sweep().catch((e) => d.log(`The cleanup at start failed: ${e.message}`));
  armSweep(d);
  const turns = await scan(d);
  d.log(`Daemon ${d.version} for ${d.home}: ${turns.length} turn folders (${turns.filter((t) => t.state === 'running').length} running).`);
  // A turn under another version is that version’s daemon’s: its shim talks only there (relay.mjs, #759).
  await d.brk.load?.(await ownTurns(d, turns));
  checkIdle(d);
  return turns;
}

/**
 * Stops the daemon's timers, checks and connections, and returns the broker's close: it resolves once the broker's
 * writes started before it have settled, and the broker starts none after it. The daemon's own writes are not in it: a
 * start's launch (daemon-start.mjs), a kill timer already running (daemon-stop.mjs), a sweep or ack (cleanup*.mjs) and
 * a held stdin line (daemon-write.mjs). Covering them is #426's follow-up.
 * @param {Daemon} d
 */
function closeDaemon(d) {
  d.closed = true;
  const flushed = d.brk.close?.();
  if (d.idleTimer) d.timers.clearTimeout(d.idleTimer);
  if (d.sweepTimer) d.timers.clearTimeout(d.sweepTimer);
  for (const t of d.killTimers.values()) d.timers.clearTimeout(t);
  d.killTimers.clear();
  d.shells.clear();
  for (const child of d.checking) {
    try {
      child.kill('SIGKILL');
    } catch {}
  }
  closeRelays(d);
  for (const c of [...d.conns]) c.close();
  return flushed;
}
