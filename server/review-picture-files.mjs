// The files of a review’s pictures as its reviewers get them (#2581, server/review-pictures.mjs): each as it is, never
// scaled or encoded again, within what a model takes (REVIEW_PICTURES), at a path named by its type, as a backend that
// reads a file by its extension needs it (#1307). A review keeps its files without one, so each is copied once into the
// review’s folder of typed copies, named by its bytes’ hash, beside its files, and read from there.

import { randomBytes } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { chmod, lstat, open, readdir, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';

import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { MODEL_IMAGE_TYPES } from '../shared/remote-protocol-parts.mjs';
import { extensionOf } from './attachment-extension.mjs';
import { writeDraft } from './file-draft.mjs';
import { madeFolder, reviewFolder } from './review-folders.mjs';
import { chunksOf, hasBytes, OPEN_FLAGS } from './review-picture-bytes.mjs';

export { verifiedBytes, verifiedFile, verifiedSync } from './review-picture-bytes.mjs';

/** The kinds of picture that go (shared/remote-protocol-parts.mjs, MODEL_IMAGE_TYPES): a tool reply takes the same. */
const SENT = new Set(MODEL_IMAGE_TYPES);

/**
 * A picture as it goes: its typed copy’s path, and the size and hash its bytes are checked against wherever they’re
 * read (verifiedBytes, verifiedSync), and the file it was checked as (copy), which each of them, and the turn that lets
 * its agent open it (grantTo), holds it to.
 * @typedef {{ kind: 'review-picture', name: string, file: string, type: string, size: number, sha256: string, path: string, copy?: Copy, threadId: string, itemId: string, blockId: string, handle: string, revision: number }} Picture
 */
/** The file a typed copy was checked as: its device and inode. @typedef {{ dev: number, ino: number }} Copy */
/**
 * Why a picture was left out: past what’s left of the turn’s or the read’s count or bytes (room), or a file that couldn’t
 * be read or copied just now (unread: a write that failed, a file gone or changed), both of which a fresh read or the
 * next turn tries again (comesAgain); larger than any turn or read carries (whole); past what a model takes of one
 * (large); of a kind no model takes (kind); or one whose size the review never recorded, so it can’t be told a picture
 * a model takes (undecodable).
 * @typedef {'room' | 'unread' | 'whole' | 'large' | 'kind' | 'undecodable'} Why
 */

/**
 * Whether a picture left out for this why is still due: not had, so the next turn or a read tries it again
 * (designs/architecture/review-pictures.md, “Failures”). Every other why names it once a revision, as all there is of it. @param {string} why
 */
export const comesAgain = (why) => why === 'room' || why === 'unread';
/**
 * A picture left out, and for one whole, large or of another kind, the path of its typed copy, which the agent may
 * open with its file tool (fitWithin’s files) and its turn lets it read.
 * @typedef {{ name: string, itemId: string, blockId: string, why: Why, path?: string, copy?: Copy }} Left
 */
/** A review’s picture: its name, type, size, side lengths, hash and where its bytes are. @typedef {{ name: string, type: string, size: number, width?: number, height?: number, sha256?: string, from: string }} Source */
/** A picture as it’s sent: its type, size, hash, the path it’s read at and the file it was checked as. @typedef {{ type: string, size: number, sha256: string, path: string, copy: Copy }} Sent */

/**
 * The pictures of a review item’s current revision, where their bytes are on this computer. A video isn’t one.
 * @param {{ store: any, blobs: any }} assets @param {string} threadId @param {any} it
 * @returns {Source[]}
 */
export function picturesOf({ store, blobs }, threadId, it) {
  if (it?.kind !== 'block' || it.block?.type !== 'review') return [];
  const folder = reviewFolder(store, threadId, `${it.id}.files`);
  return (it.files ?? []).flatMap((/** @type {any} */ f) => {
    if (!String(f.type ?? '').startsWith('image/')) return [];
    // A copy’s name is a plain name in the review’s folder, never a path that leads out of it.
    const from = f.copy ? folder && basename(String(f.copy)) === f.copy && join(folder, f.copy) : blobs?.typedPathOf(f.sha256, extensionOf(f));
    return from ? [{ name: String(f.name), type: f.type, size: f.size ?? 0, width: f.width, height: f.height, sha256: f.sha256, from }] : [];
  });
}

/** How many bytes a picture is as base64, as a model’s limit counts it. @param {number} size */
const base64Bytes = (size) => Math.ceil(size / 3) * 4;

/**
 * Why a picture can’t go to a model at all, or null when it can: its kind, its side lengths (a review records them as it
 * takes the file; one with none recorded can’t be told safe), and its size as base64.
 * @param {Source} p @returns {Why | null}
 */
function refusedOf(p) {
  if (!SENT.has(p.type)) return 'kind';
  if (!p.width || !p.height) return 'undecodable';
  if (Math.max(p.width, p.height) > REVIEW_PICTURES.side || base64Bytes(p.size) > REVIEW_PICTURES.base64Bytes) return 'large';
  return null;
}

/**
 * Whether a picture can go as an image, by what the review recorded of it, before any copy: of a kind and size a model
 * takes, and within what one turn or read carries. One that can’t is only named, with its file’s path where the agent
 * opens files (fitWithin’s files). @param {Source} p
 */
export const carriable = (p) => refusedOf(p) === null && p.size <= REVIEW_PICTURES.bytes;

/**
 * The copies one turn’s start has checked (typedCopy), by path, so its grants and its fitting check each copy once.
 * @typedef {Map<string, Promise<Sent | null>>} Checks
 */

/**
 * One picture as a backend reads it, at its typed copy. Null for one that can’t be read. @param {any} store @param {string} threadId @param {any} it @param {Source} p
 * @param {Checks} [checks]
 * @returns {Promise<Picture | null>}
 */
async function sent(store, threadId, it, p, checks) {
  const at = {
    kind: /** @type {const} */ ('review-picture'),
    name: p.name,
    threadId,
    itemId: it.id,
    blockId: it.block.id,
    handle: it.handle,
    revision: it.revision ?? 1,
  };
  try {
    const file = await checkedCopy(store, reviewFolder(store, threadId, `${it.id}.typed`), p, checks);
    return file ? { ...at, file: fileName(p.name, p.type), ...file } : null;
  } catch (e) {
    // A file that couldn’t be read or written just now (a full disk, a file gone) is tried again (why: unread). One
    // with no error code isn’t the file system’s: it’s logged, as a fault to look into, and tried again the same way.
    if (typeof (/** @type {any} */ (e)?.code) !== 'string')
      console.error(`Postbox couldn’t make the typed copy of the review picture “${p.name}”; it tries again at the next turn or read:`, e);
    return null;
  }
}

/** A typed copy’s name, without its extension: its bytes’ hash. @param {string} sha256 */
export const typedName = (sha256) => sha256.slice(0, 32);

/**
 * Whether a review’s folder of typed copies is where Postbox’s data puts it: a real folder, reached through no link
 * below the data folder, so neither a copy found there nor a path a turn is let read leads elsewhere.
 * @param {any} store @param {string} folder
 */
async function contained(store, folder) {
  if (!store?.dir || !(await lstat(folder).catch(() => null))?.isDirectory()) return false;
  const [real, root] = await Promise.all([realpath(folder).catch(() => ''), realpath(store.dir).catch(() => '')]);
  return Boolean(real && root) && real === join(root, relative(store.dir, folder));
}

/** Whether a file is as Postbox writes a typed copy: read-only to its owner alone, and owned by this process’s user. @param {import('node:fs').Stats} s */
const ownCopy = (s) => process.platform === 'win32' || ((s.mode & 0o777) === 0o400 && s.uid === process.getuid?.());

/**
 * The file at path, if it’s a copy of the picture that no other name can change: a regular file, not a link, with one
 * name, written as Postbox writes one (ownCopy), the same file as the one opened, and, read through that one opening,
 * of the picture’s size and hash, read and hashed once while the file is unchanged (hasBytes); else null. One left with
 * another mode (an earlier version’s 0600) or owner is made again. Its device and inode are what each later reader
 * holds it to (Copy). @param {string} path @param {Source} p
 * @returns {Promise<Copy | null>}
 */
async function sameCopy(path, p) {
  const s = await lstat(path).catch(() => null);
  if (!s?.isFile() || s.nlink !== 1) return null;
  const h = await open(path, OPEN_FLAGS).catch(() => null);
  if (!h) return null;
  try {
    const o = await h.stat();
    if (o.ino !== s.ino || o.dev !== s.dev || !ownCopy(o)) return null;
    return (await hasBytes(h, o, p)) ? { dev: o.dev, ino: o.ino } : null;
  } finally {
    await h.close();
  }
}

/**
 * typedCopy, once a turn’s start for each copy (checks): its grants and its fitting share the one check. Without
 * checks, as for a read, each call checks again. @param {any} store @param {string | null} folder @param {Source} p @param {Checks} [checks]
 */
function checkedCopy(store, folder, p, checks) {
  if (!checks || !folder || !p.sha256) return typedCopy(store, folder, p);
  const key = join(folder, `${typedName(p.sha256)}${extensionOf(p)}`);
  let got = checks.get(key);
  if (!got) checks.set(key, (got = typedCopy(store, folder, p)));
  return got;
}

/** The typed copies being written, by path: one at a time for each (oneAtATime). @type {Map<string, Promise<unknown>>} */
const writing = new Map();

/** Runs make once every earlier one for this path has ended, however it ended. @template T @param {string} path @param {() => Promise<T>} make @returns {Promise<T>} */
function oneAtATime(path, make) {
  const run = (writing.get(path) ?? Promise.resolve()).then(make, make);
  const ended = run.then(
    () => {},
    () => {},
  );
  writing.set(path, ended);
  void ended.then(() => writing.get(path) === ended && writing.delete(path));
  return run;
}

/**
 * A picture’s typed copy, made once: one there already with its bytes and no other name (sameCopy), else a new one,
 * written read-only through a temporary file and a rename, so nothing left at its name is followed, and only in the
 * review’s own folder (contained). One writer a path at a time (oneAtATime), each looking again first, so two that
 * need one copy get one file (#2581). @param {any} store
 * @param {string | null} folder @param {Source} p @returns {Promise<Sent | null>}
 */
async function typedCopy(store, folder, p) {
  if (!folder || !p.sha256) return null;
  const path = join(folder, `${typedName(p.sha256)}${extensionOf(p)}`);
  const made = { type: p.type, size: p.size, sha256: p.sha256, path };
  const found = (await contained(store, folder)) && (await sameCopy(path, p));
  if (found) return { ...made, copy: found };
  return oneAtATime(path, () => writtenCopy(store, folder, p, made));
}

/** typedCopy’s write, one at a time for its path: none if another wrote a copy meanwhile. @param {any} store @param {string} folder @param {Source} p @param {Omit<Sent, 'copy'>} made @returns {Promise<Sent | null>} */
async function writtenCopy(store, folder, p, made) {
  const { path } = made;
  const found = (await contained(store, folder)) && (await sameCopy(path, p));
  if (found) return { ...made, copy: found };
  // Streamed from the file as it was opened, in chunks (chunksOf), and kept only with the picture’s size and hash.
  const source = await open(p.from, OPEN_FLAGS).catch(() => null);
  if (!source) return null;
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const s = await source.stat();
    if (!s.isFile() || s.size !== p.size) return null;
    madeFolder(folder);
    if (!(await contained(store, folder))) return null;
    const wrote = await writeDraft(temporary, chunksOf(source, p.size), { what: 'A review picture’s copy' });
    if (wrote.size !== p.size || wrote.sha256 !== p.sha256) return null;
    await chmod(temporary, 0o400);
    await rename(temporary, path);
  } finally {
    await source.close();
    await rm(temporary, { force: true }); // none once it’s renamed into place
  }
  const copy = await sameCopy(path, p);
  return copy ? { ...made, copy } : null;
}

/** A picture’s name with its type’s extension, as a backend that reads by extension needs it (#1307). @param {string} name @param {string} type */
const fileName = (name, type) => {
  const ext = extensionOf({ type });
  return name.toLowerCase().endsWith(ext) || (ext === '.jpg' && /\.jpeg$/i.test(name)) ? name : `${name}${ext}`;
};

/**
 * The pictures that go, in order, and the rest by name, with why: at most `room.count` of them and `room.bytes`
 * together, each as it is. With `files`, one no turn or read carries (whole, large, kind) gets a typed copy too, at a
 * path its agent may open with its file tool; without, as on a host, it has no file there and is only named.
 * @param {any} store @param {string} threadId @param {any} it @param {Source[]} list
 * @param {{ count: number, bytes: number }} room  what’s left, which this takes from
 * @param {{ files?: boolean, checks?: Checks }} [o]  checks: the copies this turn’s start has checked
 * @returns {Promise<{ given: Picture[], left: Left[] }>}
 */
export async function fitWithin(store, threadId, it, list, room, { files = false, checks } = {}) {
  /** @type {Picture[]} */
  const given = [];
  /** @type {Left[]} */
  const left = [];
  for (const p of list) {
    /** @param {Why} why @param {Picture | null} [at]  its copy, for one whose file the agent may open */
    const out = (why, at) => left.push({ name: p.name, itemId: it.id, blockId: it.block.id, why, ...(at ? { path: at.path, copy: at.copy } : {}) });
    const refused = refusedOf(p) ?? (p.size > REVIEW_PICTURES.bytes ? 'whole' : null);
    // One whose file the agent would open but whose copy couldn’t be made just now is tried again (unread).
    const copy = refused && files && refused !== 'undecodable' ? await sent(store, threadId, it, p, checks) : null;
    if (refused) out(files && refused !== 'undecodable' && !copy ? 'unread' : refused, copy);
    else if (room.count <= 0 || p.size > room.bytes) out('room');
    else {
      const pic = await sent(store, threadId, it, p, checks);
      if (!pic) out('unread');
      else {
        given.push(pic);
        room.count -= 1;
        room.bytes -= pic.size;
      }
    }
  }
  return { given, left };
}

/**
 * The typed copies a running turn here lets its agent open by path (ctx.readFiles), each with how many turns do. Its
 * harness opens the path itself, at any time in the turn, so the copy stays as long as the grant: tidyTyped leaves it,
 * and tidies once the last turn that granted it has ended (granted). @type {Map<string, number>}
 */
const grants = new Map();
/** The reviews whose tidy left a granted copy, by folder, to tidy again once no turn grants it. @type {Map<string, () => Promise<void>>} */
const tidyLater = new Map();

/**
 * The typed copy of each of these pictures, made or found and checked once for this turn’s start (checks): what its
 * turn may let its agent open (grantTo). One that can’t be read has none.
 * @param {any} store @param {{ where: string, it: any, p: Source }[]} list @param {Checks} checks @returns {Promise<Granted[]>}
 */
export async function copiesOf(store, list, checks) {
  const out = [];
  for (const { where, it, p } of list) {
    const { given, left } = await fitWithin(store, where, it, [p], { count: 1, bytes: Number.MAX_SAFE_INTEGER }, { files: true, checks });
    const at = given[0] ?? left[0];
    if (at?.path && at.copy) out.push({ path: at.path, copy: at.copy });
  }
  return out;
}

/** A copy a turn lets its agent open: its path, and the file it was checked as. @typedef {{ path: string, copy: Copy }} Granted */

/** A copy’s file, as a turn’s grants key it. @param {Copy} c */
const fileKey = (c) => `${c.dev}:${c.ino}`;

/**
 * Lets the turn’s agent open these copies (ctx.readFiles), each as long as its name is still the file it was checked
 * as, and the turn keeps which file each path was (pictureReads), so a read gives no path it can’t open, nor one whose
 * file changed since its turn let it (mayOpen); each copy stays while the turn runs (granted), as the grant does.
 * Without rules (a turn written into a live Claude Code process, or a copy a read gives), the turn holds them, its
 * arguments don’t, and its permission_prompt allows each one’s Read (grantedRead).
 * @param {any} turn @param {any} ctx @param {Granted[]} files @param {{ rules?: boolean }} [o]
 */
export function grantTo(turn, ctx, files, { rules = true } = {}) {
  const fresh = files.filter((f) => turn.pictureReads?.get(f.path) !== fileKey(f.copy) && stillIs(f));
  if (!fresh.length) return;
  if (rules) ctx.readFiles = [...new Set([...(ctx.readFiles ?? []), ...fresh.map((f) => f.path)])];
  turn.pictureReads = new Map([...(turn.pictureReads ?? []), ...fresh.map((f) => /** @type {[string, string]} */ ([f.path, fileKey(f.copy)]))]);
  granted(
    fresh.map((f) => f.path),
    turn.exited ?? Promise.resolve(),
  );
}

/**
 * Whether a tool call is a Read of a copy the session’s running turn lets its agent open (grantTo), still the file it
 * was checked as: permission_prompt allows it with no card (#2581), as a Read rule would have, for a turn that holds
 * a copy without one: one written into a live Claude Code process, or one whose read gave the copy’s path (#2731).
 * @param {any} turn @param {unknown} tool @param {any} input
 */
export function grantedRead(turn, tool, input) {
  const path = tool === 'Read' && typeof input?.file_path === 'string' ? input.file_path : null;
  const key = path ? turn?.pictureReads?.get(path) : undefined;
  if (!key) return false;
  const s = lstatSync(/** @type {string} */ (path), { throwIfNoEntry: false });
  return Boolean(s?.isFile() && fileKey(s) === key);
}

/** Whether a copy’s name is still the file it was checked as. @param {Granted} f */
function stillIs(f) {
  const s = lstatSync(f.path, { throwIfNoEntry: false });
  return Boolean(s?.isFile() && fileKey(s) === fileKey(f.copy));
}

/** Whether the turn lets its agent open this copy: its path, as the file it was checked as. @param {any} turn @param {{ path?: string, copy?: Copy }} at */
export const mayOpen = (turn, at) => Boolean(at.path && at.copy && turn?.pictureReads?.get(at.path) === fileKey(at.copy));

/**
 * Keeps each of these copies while `until` hasn’t settled (a turn’s exit), as the grant to open it lasts.
 * @param {string[]} paths @param {Promise<unknown>} until
 */
function granted(paths, until) {
  const own = [...new Set(paths)];
  for (const p of own) grants.set(p, (grants.get(p) ?? 0) + 1);
  const end = () => {
    const folders = new Set();
    for (const p of own) {
      const n = (grants.get(p) ?? 1) - 1;
      if (n > 0) grants.set(p, n);
      else {
        grants.delete(p);
        folders.add(dirname(p));
      }
    }
    for (const f of folders) {
      const again = tidyLater.get(f);
      if (again && ![...grants.keys()].some((p) => dirname(p) === f)) {
        tidyLater.delete(f);
        again().catch(() => {}); // housekeeping: the review’s next update tidies what this can’t
      }
    }
  };
  until.then(end, end);
}

/**
 * Removes the typed copies a review’s current files don’t have (#2581): those an update replaced, one a read of an
 * earlier revision made since (#2731), and what a crash left, so after it the folder holds at most one copy a picture
 * the review shows (review-copies.mjs, tidy). A temporary file is named by its copy too, so one being written for a
 * picture the review shows stays. A copy a running turn lets its agent open stays until that turn ends (granted). The
 * item is read, then written to disk, before anything goes.
 * @param {any} store @param {string} threadId @param {string} itemId
 */
export async function tidyTyped(store, threadId, itemId) {
  const folder = reviewFolder(store, threadId, `${itemId}.typed`);
  const names = folder ? await readdir(folder).catch(() => []) : [];
  const item = store.pending.item(threadId, itemId);
  if (!folder || !item || !names.length) return;
  const shown = new Set((item.files ?? []).filter((/** @type {any} */ f) => f.sha256).map((/** @type {any} */ f) => typedName(f.sha256)));
  const unshown = names.filter((n) => !shown.has(n.slice(0, 32)));
  const gone = unshown.filter((n) => !grants.has(join(folder, n)));
  if (gone.length < unshown.length) tidyLater.set(folder, () => tidyTyped(store, threadId, itemId));
  if (!gone.length) return;
  await store.flush();
  // Looked at again, one by one: a turn may have been let open one while the flush ran, as a read of an earlier revision does.
  for (const n of gone) {
    if (grants.has(join(folder, n))) tidyLater.set(folder, () => tidyTyped(store, threadId, itemId));
    else await rm(join(folder, n), { force: true });
  }
}
