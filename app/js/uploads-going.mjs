// The uploads this page is sending, by the id each carries to the server (#2064). A message can be sent while its files
// still upload, so an upload outlives its composer chip: the sent message’s chip shows how far it has got, and can
// stop it, from here. Each is kept until it ends, landed, failed or stopped; one that landed leaves the file it became,
// for a message that comes back to its composer, or goes again, still naming the upload.

import { uploadIds } from '/shared/upload-id.mjs';
import { ask } from './requests.mjs';

/** @typedef {{ percent?: number, stop: () => void, notes: Set<HTMLElement> }} Going */

/** @type {Map<string, Going>} */
const going = new Map();
/** The file each upload of this page became. @type {Map<string, { fileId: string, name: string, size: number, type: string }>} */
const became = new Map();
/**
 * How many large uploads go at once. The browser opens six connections to Postbox, its tabs share them, and each tab
 * holds one for its events, so this leaves one for Send and Stop with three tabs open.
 */
const AT_ONCE = 2;
/** A file this small, in bytes, is soon sent, so it doesn’t wait behind large ones. */
const SMALL = 1_000_000;
let running = 0;
/** @type {(() => void)[]} */
const inLine = [];

/** Runs an upload once fewer than AT_ONCE large ones are running, in the order asked. @template T @param {number} size @param {() => Promise<T>} run */
export async function inTurn(size, run) {
  if (size <= SMALL) return run();
  if (running >= AT_ONCE) await new Promise((/** @type {(v?: any) => void} */ next) => inLine.push(next));
  else running++;
  try {
    return await run();
  } finally {
    // Its place goes straight to the next, so none that asks meanwhile takes it.
    const next = inLine.shift();
    if (next) next();
    else running--;
  }
}

/** An upload landed as this file. @param {string} id @param {{ fileId: string, name: string, size: number, type: string }} file */
export const uploadBecame = (id, file) => became.set(id, file);

/**
 * A message’s attachment as it is now, when the message is sent again or comes back to its composer: the file its
 * upload became, the upload while it goes, or null for one that ended without its file. @param {any} a
 */
export function asItIsNow(a) {
  if (a.kind !== 'file' || a.fileId) return a;
  const { uploadId, ...rest } = a;
  const file = became.get(uploadId);
  if (file) return { ...rest, ...file };
  const g = going.get(uploadId);
  return g ? { ...a, uploading: true, percent: g.percent } : null;
}

/** What an upload’s chip says while it goes, with how much has gone once that’s known. @param {number} [percent] */
export const uploadingNote = (percent) => (percent === undefined ? ' · uploading…' : ` · uploading… ${percent}%`);

/** A new upload’s id, which says it’s this page’s: the server waits for one behind another of the same page. */
export const newUploadId = uploadIds();

/** An upload began, with its way to stop it. @param {string} id @param {() => void} stop */
export function uploadBegan(id, stop) {
  going.set(id, { stop, notes: new Set() });
}

/**
 * How far it has got, as a whole percent, written into each sent chip’s note that shows it, as text alone so no repaint
 * takes focus from its Stop button (#870). @param {string} id @param {number} percent
 */
export function uploadProgressed(id, percent) {
  const g = going.get(id);
  if (!g) return;
  g.percent = percent;
  for (const note of g.notes) {
    // A chip painted again leaves its old note off the page.
    if (note.isConnected) note.textContent = uploadingNote(percent);
    else g.notes.delete(note);
  }
}

/** It ended: the server says how, on the message’s chip. @param {string} id */
export function uploadEnded(id) {
  going.delete(id);
}

/**
 * Stops a sent message’s upload. The server hears it from the request ending; one that hasn’t its request yet is in line
 * behind others, so the server is told, and its agents don’t wait for that. @param {string} id
 */
export function stopSent(id) {
  going.get(id)?.stop();
  going.delete(id);
  // Not heard, the upload’s turn still comes, and the server’s wait for it ends.
  void ask(`/api/uploads/${id}/stop`).catch(() => {});
}

/** The upload with this id, while this page is sending it. @param {string} id */
export const goingUpload = (id) => going.get(id);

/** Whether this page is sending any upload, which a load would stop. */
export const uploadsGoing = () => going.size > 0;
