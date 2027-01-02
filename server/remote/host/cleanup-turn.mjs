// One turn’s cleanup (#120; designs/architecture/remote-hosts.md, “What the daemon deletes, and when”): its files at
// the end, its logs once acked, the cap, and its folder past logRetention, with the agent file a turn’s start wrote.

import { promises as fsp } from 'node:fs';
import { ATTACHMENTS_DIR, FILE_MODE, TURN_FILES, validateRunnerRecord } from '../../../shared/remote-protocol.mjs';
import { dropAdvisorFolder } from './cleanup-advisor.mjs';
import {
  ACK_FILE,
  AGENT_RECORD,
  KEEP,
  LOGS,
  lstat,
  newest,
  readAck,
  readJson,
  START_GRACE_MS,
  sha256,
  sizeOf,
  turnDir,
  unlink,
  writeAtomic,
} from './cleanup-files.mjs';

import { dropAgentPlugin } from './cleanup-plugin.mjs';

/** @typedef {import('./cleanup-files.mjs').Cleanup} Cleanup @typedef {import('./cleanup-files.mjs').Swept} Swept */
/** @typedef {import('./cleanup-files.mjs').TurnState} TurnState */

/** @param {Cleanup} cl @param {string} dir @returns {Promise<{ state: TurnState, version: string | null, told?: boolean }>} */
async function stateOf(cl, dir) {
  if (await lstat(`${dir}/${TURN_FILES.exit}`)) return { state: 'ended', version: null };
  const rec = validateRunnerRecord(await readJson(cl, `${dir}/${TURN_FILES.runner}`));
  if (rec.ok) {
    const same = await cl.sameProcess(rec.msg);
    // A runner that can’t be told is running, so its folder and version stay; told: false keeps the cap from stopping it (#1606).
    return { state: same === false ? 'interrupted' : 'running', version: rec.msg.version, ...(same === null ? { told: false } : {}) };
  }
  // No runner.json yet: a turn being started, or one whose runner never got going.
  return { state: cl.now() - (await newest(dir)) < START_GRACE_MS ? 'starting' : 'interrupted', version: null };
}

// ── The agent file ──

/**
 * Removes the agent file a turn wrote, if it still holds what was written (by its hash), then the record. No other
 * turn shares it: writeAgentFile never writes over a file that’s there.
 * @param {Cleanup} cl @param {string} turn @param {string} dir
 */
async function dropAgentFile(cl, turn, dir) {
  const rec = await readJson(cl, `${dir}/${AGENT_RECORD}`);
  if (!rec || typeof rec.path !== 'string' || !rec.path.startsWith('/') || !rec.path.endsWith('.json') || typeof rec.sha256 !== 'string') {
    if (rec !== undefined) await unlink(cl, `${dir}/${AGENT_RECORD}`);
    return;
  }
  const st = await lstat(rec.path);
  if (st?.isFile()) {
    const text = await fsp.readFile(rec.path).catch(() => null);
    if (text && sha256(text) === rec.sha256) await unlink(cl, rec.path);
    else cl.log(`Turn ${turn}’s agent file ${rec.path} has changed since the daemon wrote it, so it stays.`);
  }
  await unlink(cl, `${dir}/${AGENT_RECORD}`);
}

/** Removes what a turn’s start wrote outside its folder: a Kiro agent file, an Antigravity plugin, or an advisor’s folder. @param {Cleanup} cl @param {string} turn @param {string} dir */
export async function dropOutside(cl, turn, dir) {
  await dropAgentFile(cl, turn, dir);
  await dropAgentPlugin(cl, turn, dir);
  await dropAdvisorFolder(cl, turn, dir);
}

// ── A turn ──

/**
 * One turn’s cleanup: its files at the end, its logs once acked, the cap, and its folder past logRetention.
 * @param {Cleanup} cl @param {string} turn @param {Swept} done
 * @returns {Promise<{ state: TurnState, version: string | null, told?: boolean } | null>}
 */
export async function tidy(cl, turn, done) {
  const dir = await turnDir(cl, turn);
  if (!dir) return null;
  const st = await stateOf(cl, dir);
  const { logRetention, logMaxBytes } = cl.settings();
  if (st.state !== 'running' && st.state !== 'starting' && cl.now() - (await newest(dir)) > logRetention) {
    await dropOutside(cl, turn, dir);
    await fsp.rm(dir, { recursive: true, force: true });
    cl.capped.delete(turn);
    done.folders.push(turn);
    cl.log(`Deleted turn ${turn}’s folder: nothing in it changed for ${Math.round(logRetention / 3_600_000)} h (logRetention).`);
    return st;
  }
  await emptyErr(cl, turn, dir, logMaxBytes, done);
  if (st.state === 'running') {
    if (st.told !== false) await capRunning(cl, turn, dir, logMaxBytes, done);
    return st;
  }
  if (st.state !== 'ended') return st;
  await tidyEnded(cl, turn, dir, done);
  return st;
}

/** err.log over the cap, in any state: emptied, since nothing reads it by offset. @param {Cleanup} cl @param {string} turn @param {string} dir @param {number} logMaxBytes @param {Swept} done */
async function emptyErr(cl, turn, dir, logMaxBytes, done) {
  const err = `${dir}/${TURN_FILES.err}`;
  const errSize = await sizeOf(err);
  if (errSize > logMaxBytes) {
    await fsp.truncate(err, 0).catch((e) => cl.log(`Couldn’t empty ${err}: ${e.message}`));
    await fsp.appendFile(err, `postbox daemon: err.log passed logMaxBytes (${logMaxBytes} bytes) at ${errSize} bytes and was emptied.\n`, {
      mode: FILE_MODE,
    });
    done.emptied.push(turn);
  }
}

/** A running turn’s logs over the cap stop it, once (designs/architecture/remote-hosts.md, “What the daemon deletes, and when”). @param {Cleanup} cl @param {string} turn @param {string} dir @param {number} logMaxBytes @param {Swept} done */
async function capRunning(cl, turn, dir, logMaxBytes, done) {
  const err = `${dir}/${TURN_FILES.err}`;
  const over = [];
  for (const f of [TURN_FILES.out, TURN_FILES.in]) {
    const size = await sizeOf(`${dir}/${f}`);
    if (size > logMaxBytes) over.push(`${f} is ${size} bytes`);
  }
  if (over.length && !cl.capped.has(turn)) {
    cl.capped.add(turn);
    const text = `Turn ${turn} was stopped: ${over.join(' and ')}, over this host’s logMaxBytes (${logMaxBytes} bytes). A log can’t be cut while the turn writes it.`;
    cl.log(text);
    await fsp.appendFile(err, `postbox daemon: ${text}\n`, { mode: FILE_MODE }).catch(() => {});
    await cl.stopTurn(turn);
    cl.onCap(turn, text);
    done.capped.push(turn);
  }
}

/**
 * The person’s files the start carried, in the turn folder’s ATTACHMENTS_DIR: each one unlinked, then the folder. Only
 * a real folder: a link in its place is a file to tidyEnded, unlinked there, never followed.
 * @param {Cleanup} cl @param {string} dir
 */
async function dropAttachments(cl, dir) {
  const at = `${dir}/${ATTACHMENTS_DIR}`;
  if (!(await lstat(at))?.isDirectory()) return;
  for (const name of await fsp.readdir(at).catch(() => [])) {
    const f = await lstat(`${at}/${name}`);
    if (f && !f.isDirectory()) await unlink(cl, `${at}/${name}`);
  }
  // A folder the agent made in it keeps it until the turn folder goes, at logRetention.
  await fsp.rmdir(at).catch((e) => cl.log(`Couldn’t delete ${at}: ${e.message}`));
}

/** Ended: the turn’s own files go, and its logs once Postbox has acked all of out.jsonl. @param {Cleanup} cl @param {string} turn @param {string} dir @param {Swept} done */
async function tidyEnded(cl, turn, dir, done) {
  await dropOutside(cl, turn, dir);
  for (const name of await fsp.readdir(dir).catch(() => [])) {
    // A .tmp is a file being written whole (a snapshot that came late, say); it’s left to the folder’s retention.
    if (KEEP.has(name) || name.endsWith('.tmp')) continue;
    const f = await lstat(`${dir}/${name}`);
    if (f && !f.isDirectory()) await unlink(cl, `${dir}/${name}`);
  }
  await dropAttachments(cl, dir);
  const outSize = await sizeOf(`${dir}/${TURN_FILES.out}`);
  const acked = (await readAck(cl, turn)) ?? 0;
  // A harness that printed nothing has nothing to ack, and err.log is the one record of why: it stays with the
  // folder until logRetention (#1217).
  const logs = outSize ? LOGS : LOGS.filter((f) => f !== TURN_FILES.err);
  const there = await Promise.all(logs.map((f) => lstat(`${dir}/${f}`)));
  if (acked >= outSize && there.some(Boolean)) {
    if (!(await lstat(`${dir}/${ACK_FILE}`))) await writeAtomic(cl, `${dir}/${ACK_FILE}`, `${outSize}\n`);
    for (const f of logs) await unlink(cl, `${dir}/${f}`);
    done.logs.push(turn);
  }
}
