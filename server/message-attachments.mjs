// The attachments a message you send carries (POST /api/threads/:id/messages; runtime.mjs’s sendMessage), checked
// where they enter, before anything is posted or queued (#991). The page sends each upload’s name, type and size
// beside its fileId, but the upload’s record (s.files, written by POST /api/files) is what Postbox knows of it, under
// the name server/upload-name.mjs kept, so a file attachment takes all three from there: a right-to-left override the
// upload replaced can’t come back in the message, to its chip or to the agents it’s sent to. A record stored before
// that cleaning keeps its raw name, so it’s cleaned here as it’s read (#1067).
// Once sent, an attachment is read from disk where attachmentPath finds it: a stored upload, a project file or a
// review’s picture, which Assets (server/asset-service.mjs) takes as its methods.

import { join, resolve, sep } from 'node:path';
import { extensionOf } from './attachment-extension.mjs';
import { httpError } from './helpers.mjs';
import { reviewFolder } from './review-folders.mjs';
import { typedName } from './review-picture-files.mjs';
import { shownName, storedName, uploadName } from './upload-name.mjs';

/** The id a page gives an upload (#2064): “up_” and 16 to 64 letters, digits, “_” or “-”. */
export const UPLOAD_ID = /^up_[A-Za-z0-9_-]{16,64}$/;

/** The most files still uploading that one message names (#2064): each that ends writes the message’s list of them again. */
export const MOST_ARRIVING = 100;

/**
 * The attachments to store and deliver, each with only what Postbox knows of it. A file attachment whose upload is known
 * has that upload’s name (cleaned, if it was stored raw), type and size; one whose upload isn’t (removed while the
 * message was written) keeps only its kind, its fileId and its name, cleaned as an upload’s is, since the agent’s
 * prompt prints a type beside the name. A project file keeps only its kind and path, so no fileId sent beside it makes
 * its chip open another upload; the path is refused when it’s missing, or holds a character shownName replaces:
 * replacing one would point the agent at another file, or at none.
 * @param {import('./asset-service.mjs').Assets} assets @param {unknown} list  what the request sent
 * @returns {any[]}
 */
export function sentAttachments(assets, list) {
  if (!Array.isArray(list) || !list.every((a) => a !== null && typeof a === 'object')) throw httpError(422, 'attachments is a list of files, each an object.');
  const onTheirWay = list.filter((a) => a.kind !== 'project-file' && a.fileId === undefined && a.uploadId !== undefined);
  if (onTheirWay.length > MOST_ARRIVING)
    throw httpError(422, `A message takes at most ${MOST_ARRIVING} files that are still uploading. Send it once some have finished, or in parts.`);
  return list.map((a) => {
    if (a.kind === 'project-file') return projectFile(a);
    return onTheirWay.includes(a) ? arriving(a) : upload(assets, a);
  });
}

/**
 * A file still uploading as the message is sent (#2064), by the id its upload carries: its name, cleaned as an upload’s
 * is, with the type and size the page read from it, until the upload settles it (server/arriving-uploads.mjs).
 * @param {any} a
 */
function arriving(a) {
  if (typeof a.uploadId !== 'string' || !UPLOAD_ID.test(a.uploadId))
    throw httpError(422, 'An attachment still uploading is sent with the id of its upload, and this one’s isn’t one. Attach the file again.');
  // The page’s word until the upload’s own, and agents read it, so it’s a media type or nothing.
  const type = typeof a.type === 'string' && /^[\w.+-]{1,60}\/[\w.+-]{1,60}$/.test(a.type) ? { type: a.type } : {};
  const size = Number.isSafeInteger(a.size) && a.size >= 0 ? { size: a.size } : {};
  return { kind: 'file', uploadId: a.uploadId, name: uploadName(String(a.name ?? '')), ...type, ...size, upload: 'arriving' };
}

/**
 * What follows an attachment’s name for an agent while its upload hasn’t landed (#2064): that it’s still on its way, or
 * that it didn’t arrive, and why. Nothing for a file that’s there. @param {any} a
 */
export function uploadNote(a) {
  if (a?.upload === 'arriving') return ' (still uploading)';
  if (a?.upload === 'failed') return ` (didn’t arrive: ${a.error ?? 'its upload failed.'})`;
  return '';
}

/** A stored upload as a message carries it: its id, and its name (cleaned, if stored raw), type and size. @param {any} f  as s.files has it */
export const storedAttachment = (f) => ({ kind: 'file', fileId: f.id, name: storedName(f.name), type: f.type, size: f.size });

/** @param {any} a */
function projectFile(a) {
  const path = a.path;
  // A project file is attached by its path: String() of a missing one was stored as “undefined” (#1067).
  if (typeof path !== 'string' || !path)
    throw httpError(422, 'A project file is attached by its path, and this one was sent without a path. Attach it again from the project’s files.');
  const shown = shownName(path);
  if (shown !== path)
    throw httpError(422, `“${shown}” can’t be attached: its name holds a control or invisible character, such as a bidi control. Rename it first.`);
  return { kind: 'project-file', path };
}

/** @param {import('./asset-service.mjs').Assets} assets @param {any} a */
function upload(assets, a) {
  const files = assets.store.state.files;
  if (Object.hasOwn(files, a.fileId)) return storedAttachment(files[a.fileId]);
  return { kind: 'file', fileId: a.fileId, name: uploadName(String(a.name ?? '')) };
}

/**
 * A review picture’s typed copy, in its review’s own folder (review-picture-files.mjs, typedCopy): built from the
 * review it names and the hash of one of that review’s files, those it shows or keeps from an earlier revision
 * (pastFiles), never taken from the attachment’s path, so no attachment can lead elsewhere. Null when the review has
 * no such file. @param {any} store @param {any} a
 */
function reviewPicturePath(store, a) {
  const it = typeof a.threadId === 'string' && typeof a.itemId === 'string' ? store.pending.item(a.threadId, a.itemId) : null;
  const f = [...(it?.files ?? []), ...(it?.pastFiles ?? [])].find((/** @type {any} */ x) => x.sha256 && x.sha256 === a.sha256 && x.type === a.type);
  const folder = f ? reviewFolder(store, a.threadId, `${a.itemId}.typed`) : null;
  return folder ? join(folder, `${typedName(f.sha256)}${extensionOf(f)}`) : null;
}

/** Where an attachment can be read on disk: a stored upload, a file in the project’s folder, or a review’s picture (#2581). */
export function attachmentPath(assets, threadId, a) {
  if (a?.kind === 'review-picture') return reviewPicturePath(assets.store, a);
  if (a?.kind === 'file' && a.fileId) {
    const f = assets.store.state.files?.[a.fileId];
    // At a path with its extension, which some backends read a file by (#1307).
    return f?.sha256 && assets.blobs ? assets.blobs.typedPathOf(f.sha256, extensionOf(f)) : null;
  }
  if (a?.kind === 'project-file' && a.path) {
    const folder = assets.store.state.projects[assets.store.state.threads[threadId]?.projectId]?.folder;
    if (!folder) return null;
    const full = resolve(folder, String(a.path).replace(/^\/+/, ''));
    return full === resolve(folder) || full.startsWith(resolve(folder) + sep) ? full : null;
  }
  return null;
}
