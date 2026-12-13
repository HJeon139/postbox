// Snapshots, pruning and the folder’s syncs (#508’s storage design, “Snapshots and pruning”; the 1b invariants, I5):
// a snapshot is written in pieces to a temporary file, fsynced, renamed over snapshot.json, then the folder is synced,
// the log rotates to a new segment and the covered segments are deleted. Nothing of it renames or prunes once the store
// is retiring (the integrator’s review of 1a: a snapshot that outlived close() deleted the next store’s segment). Split
// from server/store-commit.mjs under the file-length rule.

import { stepOn, stepped, writeAll } from './store-commit.mjs';
import { snapshotFailed, snapshotSucceeded } from './store-retry.mjs';
import { snapshotLines } from './store-snapshot-lines.mjs';
import { SnapshotView } from './store-snapshot-view.mjs';

const PIECE = 1 << 20; // the snapshot’s text goes to the disk in pieces this long

/**
 * Writes the state to snapshot.json atomically: a temporary file, written in pieces of about 1 MB (one write of
 * the whole text converts it to bytes in one go, which blocked the loop for about half the snapshot’s time, #508’s
 * storage design, “Snapshots and pruning”), fsynced, then renamed over the snapshot. The caller syncs the folder.
 * @param {{ io: typeof import('node:fs/promises'), at: (name: string) => string, state: any, retiring?: boolean, steppedAt?: number, step?: any }} store
 * @param {Record<string, any>} [cut] @param {SnapshotView} [view]
 */
export async function writeSnapshot(store, cut = store.state, view) {
  const path = store.at('snapshot.json');
  const tmp = `${path}.${process.pid}.tmp`;
  // As lines (store-snapshot-lines.mjs, #1180), always: no string holds the whole state, so no size of it fails, and
  // the write yields every PIECE rather than stopping the server for one JSON.stringify (C5, the person’s choice on
  // #1155).
  const fh = await store.io.open(tmp, 'w');
  try {
    // The text goes out in pieces of PIECE, and a piece never splits a surrogate pair (gpt’s finding).
    let text = '';
    for (const line of snapshotLines(cut, view)) {
      text += `${line}\n`;
      if (text.length < PIECE) continue;
      while (text.length >= PIECE) text = await writePiece(store, fh, text, tmp);
      // close() began: the file is removed below, so the rest isn’t written. A 1M-item store’s snapshot held the close
      // for about 1.5 s of its 3 s bound writing pieces it then threw away.
      if (store.retiring) break;
    }
    if (!store.retiring) {
      while (text.length) text = await writePiece(store, fh, text, tmp);
      stepOn(store, 'the snapshot’s sync');
      await fh.sync();
      stepped(store);
    }
  } finally {
    await fh.close();
  }
  if (store.retiring) {
    await store.io.rm(tmp, { force: true }); // the store is closing: the folder may be another’s before this landed
    throw Object.assign(new Error('The snapshot was abandoned: the store closed while it was written.'), { code: 'ECLOSED' });
  }
  stepOn(store, 'the snapshot’s rename');
  await store.io.rename(tmp, path);
  stepped(store);
}

/**
 * Writes the first PIECE of text, or all of it when shorter, without splitting a surrogate pair; returns the rest. Each
 * piece written is a step close() waits on (#1314). @param {{ steppedAt?: number, step?: any }} store
 */
async function writePiece(store, fh, text, tmp) {
  let end = Math.min(PIECE, text.length);
  const code = text.charCodeAt(end - 1);
  if (end < text.length && code >= 0xd800 && code <= 0xdbff) end++;
  stepOn(store, 'a snapshot piece’s write');
  await writeAll(fh, Buffer.from(text.slice(0, end)), `The snapshot ${tmp}`);
  stepped(store);
  return text.slice(end);
}

/** Makes a rename, or a new segment’s directory entry, durable. @param {{ io: typeof import('node:fs/promises'), dir: string | null }} store */
export async function syncDir(store) {
  const dh = await store.io.open(/** @type {string} */ (store.dir), 'r');
  try {
    await dh.sync();
  } catch (e) {
    // One tolerance everywhere (the integrator’s review of 1a): a filesystem that can’t sync a folder says so with one
    // of these, at load and at every rename alike; any other error is the disk failing.
    if (!TOLERATED_DIR_SYNC.has(e.code)) throw e;
  } finally {
    await dh.close();
  }
}
const TOLERATED_DIR_SYNC = new Set(['EINVAL', 'ENOTSUP', 'EPERM', 'EISDIR']);

/** A snapshot attempt under the one failure policy (I5): success clears the warning, failure warns and backs off. */
export async function snapshotNow(store) {
  try {
    await takeSnapshot(store);
    snapshotSucceeded(store);
  } catch (e) {
    // An abandonment at close() is not a failed disk: no warning that promises a retry a closed store never makes (critic’s nit on 1b).
    if (e.code !== 'ECLOSED') snapshotFailed(store, e);
    throw e;
  }
}

/**
 * Writes a snapshot, starts a new log segment, and deletes the segments the snapshot covers, once the folder is synced:
 * if that fails, nothing is deleted. Runs in the writer’s loop, so never while a commit is pending, and every event in
 * the covered segments is at or below the snapshot’s seq.
 */
async function takeSnapshot(store) {
  // What’s emitted from here is past this snapshot, so it’s no part of a line with what’s in it: a load refuses a line
  // the snapshot cuts through (server/store-replay.mjs, applyGroup).
  store.emitting = null;
  const cut = { ...store.state };
  const at = cut.seq;
  const included = store.sinceSnapshot;
  // Keep the old values of the slots a live event touches while a piece goes to disk. A full copy of the state
  // ran Postbox out of memory (#1210), and reading live state at two sequences duplicates events on restart (#1180).
  const view = new SnapshotView();
  store.snapshotView = view;
  try {
    await writeSnapshot(store, cut, view);
  } finally {
    store.snapshotView = null;
  }
  await syncDir(store);
  stepped(store);
  if (store.retiring) return; // closing: the rotation and the pruning are left to the next store’s load
  await store.fh?.close();
  store.fh = null;
  const covered = await store.segments();
  store.segment = `events-${at + 1}.jsonl`;
  store.freshSegment = true;
  store.sinceSnapshot -= included;
  store.ops.clear(); // opIds are remembered for the commits newer than the latest snapshot
  store.opsRejected.clear(); // and the rejected ones with them
  for (const seg of covered) {
    if (seg.name === store.segment || store.retiring) continue;
    await store.io.rm(store.at(seg.name), { force: true });
    stepped(store);
  }
}
