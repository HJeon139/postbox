// This module cleans up a remote host (#120; designs/architecture/remote-hosts.md, “What the daemon deletes, and
// when”). Within one daemon its steps run one at a time (serial, cleanup-files.mjs), so its acks and sweeps never race
// over a turn; an older version’s daemon sweeps the same turns/ on its own. None follows a link that is the last part
// of a path it deletes, and turnEnded, sweep and removeAll delete nothing when rootProblem finds ~/.postbox-remote or
// its turns/ is a link. One turn’s cleanup is in cleanup-turn.mjs, ~/.postbox-remote’s and its versions’ in
// cleanup-root.mjs, and what they share in cleanup-files.mjs.

import { promises as fsp } from 'node:fs';
import { DIR_MODE, FILE_MODE, TURN_FILES } from '../../../shared/remote-protocol.mjs';
import { ACK_FILE, AGENT_RECORD, emptySwept, INSTALLED, lstat, readAck, readJson, serial, sha256, turnDir, unlink, writeAtomic } from './cleanup-files.mjs';
import { dropEmptyStarts, writeAgentPlugin } from './cleanup-plugin.mjs';
import { daemonHolds, retire, rootProblem } from './cleanup-root.mjs';
import { dropOutside, tidy } from './cleanup-turn.mjs';

export { ACK_FILE, AGENT_RECORD, START_GRACE_MS } from './cleanup-files.mjs';
export { compareVersions, LOCK_FRESH_MS } from './cleanup-root.mjs';

/** @typedef {import('./cleanup-files.mjs').Cleanup} Cleanup @typedef {import('./cleanup-files.mjs').Swept} Swept */

/** How often the daemon sweeps: turns, caps and old versions. */
export const SWEEP_MS = 60_000;

/**
 * The cleanup for one daemon. `stopTurn` is the daemon’s Stop without a connection; `onCap` tells Postbox a turn was
 * stopped at the cap. Every step but deletedSize and rootProblem runs on its queue.
 * @param {{ home: string, version: string, paths: ReturnType<typeof import('../../../shared/remote-protocol.mjs').hostPaths>,
 *   now?: () => number, log?: (line: string) => void,
 *   settings: () => { logRetention: number, logMaxBytes: number },
 *   sameProcess: (r: { pid: number, bootId: string, startTime: number }) => boolean | null | Promise<boolean | null>,
 *   stopTurn?: (turn: string) => Promise<unknown>, onCap?: (turn: string, text: string) => void }} o
 */
export function createCleanup({ home, version, paths: p, now = Date.now, log = () => {}, settings, sameProcess, stopTurn = async () => {}, onCap = () => {} }) {
  /** @type {Cleanup} */
  const cl = { home, version, p, now, log, settings, sameProcess, stopTurn, onCap, ids: 0, capped: new Set(), linked: new Set(), queue: Promise.resolve() };
  return {
    readAck: (/** @type {string} */ turn) => serial(cl, () => readAck(cl, turn)),
    /** @param {string} turn @param {number} upTo */
    ack: (turn, upTo) => serial(cl, () => ack(cl, turn, upTo)),
    /** @param {string} turn */
    deletedSize: (turn) => deletedSize(cl, turn),
    /** @param {string} turn @param {{ dir: string, name: string, text: string }} file */
    writeAgentFile: (turn, file) => serial(cl, () => writeAgentFile(cl, turn, file)),
    /** @param {string} turn @param {Parameters<typeof writeAgentPlugin>[2]} plugin */
    writeAgentPlugin: (turn, plugin) => serial(cl, () => writeAgentPlugin(cl, turn, plugin)),
    /** Removes a turn’s agent file or plugin now: a start that failed after writing it. @param {string} turn */
    dropOutside: (turn) =>
      serial(cl, async () => {
        const dir = await turnDir(cl, turn);
        if (dir) await dropOutside(cl, turn, dir);
      }),
    /** One turn, as it ends. @param {string} turn */
    turnEnded: (turn) =>
      serial(cl, async () => {
        if (await rootProblem(cl)) return;
        await tidy(cl, turn, emptySwept());
      }),
    sweep: () => serial(cl, () => sweep(cl)),
    /** @param {(pid: number) => void} signal */
    removeAll: (signal) => serial(cl, () => removeAll(cl, signal)),
    rootProblem: () => rootProblem(cl),
  };
}

/**
 * Records Postbox’s ack for a turn, keeping the furthest, then cleans the turn (its logs may go now). Resolves with
 * the offset kept.
 * @param {Cleanup} cl @param {string} turn @param {number} upTo
 */
async function ack(cl, turn, upTo) {
  const had = await readAck(cl, turn);
  const keep = Math.max(had ?? 0, upTo);
  const dir = await turnDir(cl, turn);
  if (dir && (had === null || keep > had)) await writeAtomic(cl, `${dir}/${ACK_FILE}`, `${keep}\n`);
  await tidy(cl, turn, emptySwept());
  return keep;
}

/**
 * The size welcome.turns and `read` give for a turn whose out.jsonl was deleted: the acked size. Null while out.jsonl
 * is there.
 * @param {Cleanup} cl @param {string} turn
 */
async function deletedSize(cl, turn) {
  if (await lstat(cl.p.turn(turn, TURN_FILES.out))) return null;
  if (!(await lstat(cl.p.turn(turn, TURN_FILES.exit)))) return null;
  return readAck(cl, turn);
}

/**
 * Writes start.agentFile to `<dir>/<name>`, 0600 (the folder made 0700 if it’s missing), recording it first so it goes
 * when the turn ends. A file already there is never written over or shared, whatever it holds: it may be the person’s
 * own, so the start fails.
 * @param {Cleanup} cl @param {string} turn @param {{ dir: string, name: string, text: string }} file  dir: the daemon’s, from KIRO_HOME
 */
async function writeAgentFile(cl, turn, { dir, name, text }) {
  const path = `${dir}/${name}`;
  await writeAtomic(cl, cl.p.turn(turn, AGENT_RECORD), JSON.stringify({ path, sha256: sha256(text) }));
  try {
    await fsp.mkdir(dir, { recursive: true, mode: DIR_MODE });
  } catch (e) {
    await unlink(cl, cl.p.turn(turn, AGENT_RECORD));
    throw new Error(`Couldn’t make the Kiro agents folder ${dir}: ${e.message}`);
  }
  try {
    await fsp.writeFile(path, text, { mode: FILE_MODE, flag: 'wx' });
  } catch (e) {
    await unlink(cl, cl.p.turn(turn, AGENT_RECORD));
    if (e.code === 'EEXIST') throw new Error(`There’s already a file at ${path}, so Postbox won’t replace it. Move it, or rename the persona.`);
    throw e;
  }
}

/** Every turn, then the empty folders agy started in, then old versions. @param {Cleanup} cl @returns {Promise<Swept>} */
async function sweep(cl) {
  const done = emptySwept();
  const bad = await rootProblem(cl);
  if (bad) {
    cl.log(bad);
    return done;
  }
  /** @type {Map<string, number>} */
  const running = new Map();
  for (const turn of await fsp.readdir(cl.p.turns).catch(() => [])) {
    const st = await tidy(cl, turn, done).catch((e) => {
      cl.log(`Cleaning turn ${turn} failed: ${e.message}`);
      return null;
    });
    if (st?.state === 'running' && st.version) running.set(st.version, (running.get(st.version) ?? 0) + 1);
  }
  await dropEmptyStarts(cl.home);
  await retire(cl, running, done).catch((e) => cl.log(`Retiring old versions failed: ${e.message}`));
  return done;
}

/**
 * For `remove`, once the turns are stopped: every agent file the turns wrote, other versions’ daemons (by `signal`),
 * then ~/.postbox-remote. Throws, deleting nothing, when the root isn’t safe to delete.
 * @param {Cleanup} cl @param {(pid: number) => void} signal  ends another version’s daemon
 */
async function removeAll(cl, signal) {
  const { p } = cl;
  const bad = await rootProblem(cl);
  if (bad) throw new Error(bad);
  for (const turn of await fsp.readdir(p.turns).catch(() => [])) {
    const dir = await turnDir(cl, turn);
    if (dir) await dropOutside(cl, turn, dir).catch((e) => cl.log(`Couldn’t remove what turn ${turn} wrote outside its folder: ${e.message}`));
  }
  for (const name of await fsp.readdir(p.root).catch(() => [])) {
    if (!INSTALLED.test(name) || name === cl.version) continue;
    const r = await readJson(cl, `${p.root}/${name}/daemon.pid`);
    // Signaled only when it’s known to be that daemon: a PID that can’t be told may be another process’s now (#1606).
    if (r && (await daemonHolds(cl, `${p.root}/${name}`)) === true) signal(r.pid);
  }
  await fsp.rm(p.root, { recursive: true, force: true });
  cl.log(`Removed ${p.root}.`);
}
