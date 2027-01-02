// The files of a review’s pictures as its reviewers get them (#2581, server/review-pictures.mjs): each as it is, never
// scaled or encoded again, within what a model takes (REVIEW_PICTURES), at a path named by its type, as a backend that
// reads a file by its extension needs it (#1307). A review keeps its files without one, so each is copied once into the
// review’s folder of typed copies, by a short name (review-picture-name.mjs), beside its files, and read from there.

import { randomBytes } from 'node:crypto';
import { chmod, lstat, open, realpath, rename, rm } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';

import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { MODEL_IMAGE_TYPES } from '../shared/remote-protocol-parts.mjs';
import { extensionOf } from './attachment-extension.mjs';
import { writeDraft } from './file-draft.mjs';
import { madeFolder, reviewFolder } from './review-folders.mjs';
import { chunksOf, hasBytes, OPEN_FLAGS } from './review-picture-bytes.mjs';
import { typedName } from './review-picture-name.mjs';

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
/** A review’s picture: its name, type, size, side lengths, hash, where its bytes are, and its typed copy’s file name. @typedef {{ name: string, type: string, size: number, width?: number, height?: number, sha256?: string, from: string, typed: string | null }} Source */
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
    const as = f.sha256 ? typedName(it, f.sha256) : null;
    const typed = as && `${as}${extensionOf(f)}`;
    return from ? [{ name: String(f.name), type: f.type, size: f.size ?? 0, width: f.width, height: f.height, sha256: f.sha256, from, typed }] : [];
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
 * A read or turn holds each typed copy it checks. A turn’s grants and fitting share a cache of those checks.
 * @typedef {{ hold: (path: string) => Promise<void> | undefined, cache?: Map<string, Promise<Sent | null>> }} Checks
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
 * a cache, as for a read, each call checks again. @param {any} store @param {string | null} folder @param {Source} p @param {Checks} [checks]
 */
async function checkedCopy(store, folder, p, checks) {
  if (!checks || !folder || !p.typed) return typedCopy(store, folder, p);
  const key = join(folder, p.typed);
  await checks.hold(key);
  if (!checks.cache) return typedCopy(store, folder, p);
  let got = checks.cache.get(key);
  if (!got) checks.cache.set(key, (got = typedCopy(store, folder, p)));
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
  if (!folder || !p.sha256 || !p.typed) return null;
  const path = join(folder, p.typed);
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
 * The typed copy of each of these pictures, made or found and checked once for this turn’s start (checks): what its
 * turn may let its agent open (grantTo). One that can’t be read has none.
 * @param {any} store @param {{ where: string, it: any, p: Source }[]} list @param {Checks} checks @returns {Promise<import('./review-picture-grants.mjs').Granted[]>}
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
