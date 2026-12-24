// A review’s files on disk (#2219, designs/architecture/review-media.md, “Where files live”), from the copy a call makes to
// its removal. A call copies each file into reviews/staged/, where nothing names it. Before the step that writes the
// event naming them, each is renamed to reviews/<thread id>/<item id>.files/<copy id>, and that folder synced, off the
// server’s thread (#2602). So an item never names a file that isn’t whole. What a crash leaves in reviews/staged/, or in
// the folder of a show whose item was never written, is rubbish, removed at the next start; what it leaves beside a
// review’s other copies goes at that review’s next update.

import { randomBytes } from 'node:crypto';
import { renameSync } from 'node:fs';
import { open, readdir, rename, rm, rmdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentFileError } from './agent-files.mjs';
import { roomCheck } from './disk-room.mjs';
import { writeDraft } from './file-draft.mjs';
import { madeFolder, madeFolders, REVIEWS, reviewFolder, syncFolder, syncFolderSoon } from './review-folders.mjs';
import { tidyTyped } from './review-picture-files.mjs';

/**
 * A file to copy: its length, its bytes from the start, as often as they’re asked for, and whether it’s still what it was.
 * @typedef {{ size: number, chunks: () => AsyncIterable<Buffer>, unchanged: () => Promise<boolean> }} Source
 */
/**
 * A copy a call made: the id its item knows it by, where it is now, whether it’s in its review’s folder, the folder
 * placeAhead put it in, made or found, and whether it’s synced there, and whether it puts a lost one back.
 * @typedef {{ copy: string, path: string, placed: boolean, aheadIn?: string, synced?: boolean, again: boolean }} Staged
 */

const stagedFolder = (/** @type {any} */ store) => join(store.dir, REVIEWS, 'staged');
/** A review’s folder of copies. @param {any} store @param {string} threadId @param {string} itemId */
const filesFolder = (store, threadId, itemId) => reviewFolder(store, threadId, `${itemId}.files`);

/** Removes what a crash left, at a start, before any call can copy: never at a Retry, when one may be. @param {any} store */
export const clearStaged = (store) => rm(stagedFolder(store), { recursive: true, force: true });

/**
 * Removes, at a start, the folders of copies placed ahead for a show whose item was never written: a crash between the
 * two leaves them, and nothing else would. Never at a Retry, when a call may be placing. Not in a data folder whose log
 * once lost a record, where the item may be the record lost, nor in a folder whose conversation isn’t in the state,
 * which settleErased decides. @param {any} store
 */
export async function clearUnnamed(store) {
  if (store.state.incomplete) return;
  const root = join(store.dir, REVIEWS);
  for (const threadId of await readdir(root).catch(() => [])) {
    if (!store.state.threads[threadId]) continue;
    for (const name of await readdir(join(root, threadId)).catch(() => []))
      if (name.endsWith('.files') && !store.item(threadId, name.slice(0, -'.files'.length)))
        await rm(join(root, threadId, name), { recursive: true, force: true });
  }
}

/**
 * Copies a file whole into reviews/staged/, synced, or throws an AgentFileError and leaves nothing. A file written to
 * meanwhile is refused: its copy could be half old, half new.
 * @param {any} store @param {Source} source @param {{ copy?: string, statfs?: import('./disk-room.mjs').Statfs }} [opts]  copy: the id to give it, for one that replaces a lost copy
 * @returns {Promise<{ sha256: string, staged: Staged }>}
 */
export async function stage(store, source, { copy, statfs } = {}) {
  const id = randomBytes(16).toString('hex');
  const path = join(stagedFolder(store), id);
  try {
    for (const named of madeFolders(stagedFolder(store))) await syncFolderSoon(named);
    const noRoom = () => new AgentFileError('There isn’t room for the file on Postbox’s disk.', 'no-room');
    const { sha256, size } = await writeDraft(path, readOf(source), { check: roomCheck(stagedFolder(store), source.size, noRoom, statfs) });
    if (size === source.size && (await source.unchanged())) return { sha256, staged: { copy: copy ?? id, path, placed: false, again: copy !== undefined } };
  } catch (e) {
    if (e instanceof AgentFileError || !('syscall' in /** @type {any} */ (e))) throw e;
    throw new AgentFileError(
      'Postbox couldn’t write the file to its data folder.',
      ['ENOSPC', 'EDQUOT'].includes(/** @type {any} */ (e).code) ? 'no-room' : 'unkept',
    );
  }
  await rm(path, { force: true });
  throw new AgentFileError('The file changed while Postbox copied it.', 'changed');
}

/** A source’s bytes, whose own failures aren’t taken for the copy’s. @param {Source} source */
async function* readOf(source) {
  try {
    yield* source.chunks();
  } catch {
    throw new AgentFileError('Postbox couldn’t read the file.', 'unopened');
  }
}

/** What names a file’s bytes on an item: its copy, or for one from before copies, its hash in the blob store. @param {{ copy?: string, sha256: string }} file */
export const idOf = (file) => file.copy ?? file.sha256;

/** Copies placed ahead of the tick that names them, by path: tidy leaves them, since their item may name them next. */
const placing = new Set();

/**
 * Puts a call’s copies in their review’s folder, synced, before the tick that names them, so its syncs don’t stop the
 * server’s thread: a busy disk took seconds over them, and every conversation waited (#2602). Those it can’t place now
 * place() puts there in its tick, and says why it can’t. A conversation that’s gone, or a store that takes nothing more,
 * gets none: a delete may have set its folder aside, and nothing would remove a folder made again.
 * @param {any} store @param {string} threadId @param {string} itemId  the item that will name them @param {Staged[]} staged
 */
export async function placeAhead(store, threadId, itemId, staged) {
  const folder = filesFolder(store, threadId, itemId);
  if (!folder || !staged.length || !store.writable || store.retiring || !store.pending.thread(threadId)) return;
  try {
    const made = madeFolders(folder);
    for (const s of staged) {
      s.aheadIn = folder;
      const to = join(folder, s.copy);
      // Noted before it’s there, so a tidy that reads the folder meanwhile leaves it.
      placing.add(to);
      await rename(s.path, to).catch((e) => {
        placing.delete(to);
        throw e;
      });
      Object.assign(s, { path: to, placed: true });
    }
    for (const named of [...made, folder]) await syncFolderSoon(named);
    for (const s of staged) s.synced = true;
  } catch (e) {
    // The disk’s refusal: place() puts them there, or says why it can’t. Anything else is a fault, not the disk’s.
    if (!(e instanceof Error && 'syscall' in e)) throw e;
  }
}

/**
 * Puts a call’s copies in their review’s folder, so the event that names them can be written next, in the same step.
 * Copies placeAhead put there and synced need nothing more. Throws, with nothing named, when they can’t be, or when a
 * file the call keeps is one the item let go of since.
 * @param {any} store @param {string} threadId @param {string} itemId @param {{ files?: { copy?: string, sha256: string }[], staged?: Staged[] }} given
 */
export function place(store, threadId, itemId, { files = [], staged = [] }) {
  const item = store.pending.item(threadId, itemId);
  const there = new Set([...(item?.files ?? []), ...(item?.pastFiles ?? []), ...staged].map(idOf));
  if (files.some((f) => !there.has(idOf(f)))) throw new AgentFileError('Another update changed this review’s files meanwhile. Send it again.');
  if (!staged.length) return;
  // A conversation erased meanwhile gets no folder back: nothing would ever remove it.
  const folder = store.pending.thread(threadId) ? filesFolder(store, threadId, itemId) : null;
  if (!folder) throw new AgentFileError('The conversation isn’t there any more.');
  if (staged.every((s) => s.synced && s.path === join(folder, s.copy))) return;
  madeFolder(folder);
  for (const s of staged) {
    const to = join(folder, s.copy);
    if (s.path !== to) renameSync(s.path, to);
    Object.assign(s, { path: to, placed: true });
  }
  syncFolder(folder);
}

/**
 * place, for a tool’s answer: why the files couldn’t be put there, or null once they are. The disk’s own words name a
 * path, so only its code is given. @param {Parameters<typeof place>} at
 */
export function notPlaced(...at) {
  try {
    place(...at);
    return null;
  } catch (e) {
    if (e instanceof AgentFileError) return e.message;
    if (!(e instanceof Error && 'syscall' in e)) throw e;
    return `Postbox couldn’t keep its files (${/** @type {any} */ (e).code}). Tell the person, so they can check Postbox’s data folder, then send it again.`;
  }
}

/**
 * Removes a call’s copies that its item didn’t take, and any it made for nothing. A lost copy put back stays, though its
 * call was refused: the item names it, and another update may have put it back too.
 * @param {Staged[]} staged @param {boolean} held  whether the item took the call’s files
 */
export async function unstage(staged, held) {
  for (const s of staged) {
    placing.delete(s.path);
    if (!(s.placed && (held || s.again))) await rm(s.path, { force: true });
  }
  // A folder placeAhead made for a call that was refused goes once it’s empty: rmdir leaves one that holds anything.
  if (!held) for (const folder of new Set(staged.flatMap((s) => s.aheadIn ?? []))) await rmdir(folder).catch(() => {});
}

/**
 * Removes the copies in a review’s folder that its item doesn’t name: those an update let go of, and any a crash left.
 * The folder is read, then the item as written, then that is on disk, and only then is anything removed: a copy placed
 * meanwhile is named by then, and no event that a crash could lose decides what goes.
 * @param {any} store @param {string} threadId @param {string} itemId
 */
export async function tidy(store, threadId, itemId) {
  const folder = filesFolder(store, threadId, itemId);
  const names = folder ? await readdir(folder).catch(() => []) : [];
  const item = store.pending.item(threadId, itemId);
  if (!folder || !item) return;
  const named = new Set([...(item.files ?? []), ...(item.pastFiles ?? [])].map(idOf));
  const gone = names.filter((n) => !named.has(n) && !placing.has(join(folder, n)));
  if (!gone.length) return;
  await store.flush();
  for (const n of gone) await rm(join(folder, n), { force: true });
}

/** tidy and tidyTyped, after an update, not waited for. Housekeeping: what it can’t do now, the review’s next update does. @param {any} store @param {string} threadId @param {string} itemId */
export function tidySoon(store, threadId, itemId) {
  // And the typed copies of its pictures that an update let go of (review-picture-files.mjs, #2581).
  Promise.all([tidy(store, threadId, itemId), tidyTyped(store, threadId, itemId)]).catch((e) => {
    if (store.writable && !store.retiring)
      console.error(`Postbox couldn’t remove a review’s replaced files yet: ${e.message}. It tries again at the review’s next update.`);
  });
}

/**
 * Whether a file’s bytes are on disk, as its copy or in the blob store, and as many as its record says.
 * @param {{ store: any, blobs: import('./blobs.mjs').Blobs | null }} assets @param {string} threadId @param {string} itemId @param {{ copy?: string, sha256: string, size: number }} file
 */
export async function isWhole({ store, blobs }, threadId, itemId, file) {
  const folder = filesFolder(store, threadId, itemId);
  const path = file.copy ? folder && join(folder, file.copy) : blobs?.pathOf(file.sha256);
  const st = path && (await stat(path).catch(() => null));
  return !!st && st.isFile() && st.size === file.size;
}

/** Opens a copy to be sent, or gives null for one that’s gone or cut short. The caller closes it. @param {any} store @param {string} threadId @param {string} itemId @param {{ copy: string, size: number }} file */
export async function openCopy(store, threadId, itemId, file) {
  const folder = filesFolder(store, threadId, itemId);
  const fh = folder && (await open(join(folder, file.copy), 'r').catch(() => null));
  if (!fh) return null;
  if ((await fh.stat()).size === file.size) return fh;
  await fh.close();
  return null;
}
