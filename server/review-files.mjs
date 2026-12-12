// A review block’s files (#780, note as_BkHPLMds v3): images an agent names for a review, read from its own
// folders as show_app’s data files are (server/agent-files.mjs), checked by their bytes, copied into the blob
// store and kept on the item with each revision. The page loads one only by the item’s route, by its name and
// SHA-256 (servedReviewFile), never by a path in the content.

import { basename } from 'node:path';
import { LIMITS, REVIEW_IMAGES, REVIEW_SKIPPED } from '../shared/limits.mjs';
import { carriesBlockFiles } from '../shared/remote-protocol.mjs';
import { AgentFileError, FILE_NAME } from './agent-files.mjs';
import { imageInfo } from './image-check.mjs';
import { skippedFile, skippedText } from './review-skips.mjs';

/** A review’s file as the item keeps it. @typedef {{ name: string, ref: string|null, sha256: string, size: number, type: string, width: number, height: number }} ReviewFile */
/** @typedef {import('./image-check.mjs').ImageInfo} ImageInfo */
/** @typedef {import('./review-skips.mjs').SkipCode} SkipCode */
/** @typedef {import('./review-skips.mjs').SkippedFile} SkippedFile */
/** The files a show or an update carries for a review; held is set once its item took them. @typedef {{ files?: ReviewFile[], skipped?: SkippedFile[], held?: boolean }} GivenFiles */

/**
 * The relative path an agent gave, kept as a key Markdown can name only when it’s plain (§1): relative, with no
 * `.` or `..` or empty segment, no backslash, no `%`, and no leading `/` or `~`. Otherwise only the name matches.
 * @param {unknown} path @returns {string | null}
 */
export function keptRef(path) {
  if (typeof path !== 'string' || !path || /[\\%]/.test(path) || /^[/~]/.test(path)) return null;
  const parts = path.split('/');
  return parts.every((p) => p !== '' && p !== '.' && p !== '..') ? path : null;
}

/**
 * Looks at the files a review names and stores the ones it can take, in the order sent: the first LIMITS.appFiles,
 * each by its name, its bytes and its size, then what they come to together. One it can’t take is skipped, with why
 * (#2219), and never fails the others. read(f, max, what) gives a file’s bytes: the agent’s folder here, or a host’s base64.
 * @param {import('./asset-service.mjs').Assets} assets @param {unknown} wanted  [{ name?, path }]
 * @param {(f: any, max: number, what: string) => Promise<Buffer>} read @param {string} [content]  the draft
 * @returns {Promise<{ files: ReviewFile[], skipped: SkippedFile[], more: number, settle: (keep: boolean) => Promise<void> }>}
 *   more: how many it skipped past the ones it lists (REVIEW_SKIPPED.files)
 */
export async function storeReviewFiles(assets, wanted, read, content = '') {
  if (!Array.isArray(wanted)) throw new AgentFileError('files is a list: [{ name?, path }].');
  const { blobs } = assets;
  if (!blobs) throw new AgentFileError('This Postbox can’t store files.');
  // Every file is read and checked before any is stored, so a call refused for its block leaves no blob behind.
  /** @type {{ name: string, path: string, buf: Buffer, info: ImageInfo }[]} */
  const checked = [];
  /** @type {SkippedFile[]} */
  const skipped = [];
  for (const f of wanted.slice(0, LIMITS.appFiles)) {
    const file = namedFile(f);
    const got = await checkedFile(file, f, checked, read);
    if ('buf' in got) checked.push({ ...file, ...got });
    else skipped.push(skippedFile(file, got.skip, content));
  }
  const past = wanted.slice(LIMITS.appFiles);
  const listed = past.slice(0, REVIEW_SKIPPED.files - skipped.length);
  for (const f of listed) skipped.push(skippedFile(namedFile(f), 'past', content));
  return { ...(await stored(blobs, checked)), skipped, more: past.length - listed.length };
}

/** A file’s name and path as a call gives them: its own name, or its path’s last part. @param {any} f @returns {{ name: string, path: any }} */
function namedFile(f) {
  const path = typeof f === 'string' ? f : f?.path;
  return { name: typeof f?.name === 'string' && f.name ? f.name : basename(typeof path === 'string' ? path : ''), path };
}

/**
 * One file’s bytes, type and size, or why the review can’t take it beside the ones it already has.
 * @param {{ name: string, path: unknown }} file @param {any} f  the file as the call gave it, for read
 * @param {{ name: string, buf: Buffer }[]} before @param {(f: any, max: number, what: string) => Promise<Buffer>} read
 * @returns {Promise<{ buf: Buffer, info: ImageInfo } | { skip: SkipCode | { why: string } }>}
 */
async function checkedFile({ name, path }, f, before, read) {
  if (typeof path !== 'string' || !path.trim()) return { skip: 'no-path' };
  if (!FILE_NAME.test(name)) return { skip: 'name' };
  if (before.some((x) => x.name === name)) return { skip: 'same-name' };
  /** @type {Buffer} */
  let buf;
  try {
    buf = await read(f, REVIEW_IMAGES.reviewImageBytes, `the file “${name}”`);
  } catch (e) {
    if (e instanceof AgentFileError && e.code) return { skip: e.code };
    // The system refused to open or read it, and its message names the path. Anything else is a bug, and is thrown.
    if (e instanceof Error && 'syscall' in e) return { skip: 'unopened' };
    throw e;
  }
  const info = imageOf(buf);
  if ('why' in info) return { skip: info };
  if (before.reduce((sum, x) => sum + x.buf.length, buf.length) > REVIEW_IMAGES.reviewImagesBytes) return { skip: 'together' };
  return { buf, info };
}

/** An image’s type and size by its bytes, or why a review can’t take it. @param {Buffer} buf @returns {ImageInfo | { why: string }} */
function imageOf(buf) {
  try {
    return imageInfo(buf);
  } catch (e) {
    const { code, message } = /** @type {Error & { code?: string }} */ (e);
    if (!code) throw e;
    // Its other refusals already say what to send.
    return { why: code === 'not-an-image' ? `${message} Send one of those instead.` : message };
  }
}

/**
 * Checked files put in the blob store, staged: the call that carries them settles them once it’s known whether the
 * block was shown (keptIfShown).
 * @param {import('./blobs.mjs').Blobs} blobs @param {{ name: string, path: string, buf: Buffer, info: ImageInfo }[]} checked
 * @returns {Promise<{ files: ReviewFile[], settle: (keep: boolean) => Promise<void> }>}
 */
async function stored(blobs, checked) {
  /** @type {ReviewFile[]} */
  const files = [];
  /** @type {{ sha256: string, fresh: boolean }[]} */
  const puts = [];
  try {
    for (const { name, path, buf, info } of checked) {
      const { sha256, size, fresh } = await blobs.put(buf, { staged: true });
      puts.push({ sha256, fresh });
      files.push({ name, ref: keptRef(path), sha256, size, ...info });
    }
  } catch (e) {
    // A put that failed settled its own hold (Blobs.put); the ones before it are released here, so none is left.
    await blobs.settle(puts, false);
    throw e;
  }
  return { files, settle: (keep) => blobs.settle(puts, keep) };
}

/**
 * How an agent on this computer’s review files are read: each from its folders by agentFile.
 * @param {import('./asset-service.mjs').Assets} assets @param {string} sessionId @returns {(f: any, max: number, what: string) => Promise<Buffer>}
 */
const fromFolders = (assets, sessionId) => (f, max, what) => assets.agentFile(sessionId, typeof f === 'string' ? f : f?.path, max, what);

/**
 * show_block and update_block as an agent calls them (#780): a review block’s files are read and stored here, and
 * the block goes on without them, so the catalog sees only what it validates. Any other tool, or a block with no
 * files, passes as it came. read is how a file’s bytes are had: the agent’s folders over MCP, or a host’s base64
 * for a remote turn (server/remote/turns-tools.mjs), which only that path passes.
 * @param {import('./asset-service.mjs').Assets} assets @param {string} sessionId @param {string} name  the tool @param {any} args
 * @param {(f: any, max: number, what: string) => Promise<Buffer>} [read]
 * @returns {Promise<{ args: any, files?: ReviewFile[], skipped?: SkippedFile[], more?: number, settle?: (keep: boolean) => Promise<void> }>}
 */
export async function blockFiles(assets, sessionId, name, args, read = fromFolders(assets, sessionId)) {
  if (!carriesBlockFiles(name, args)) return { args };
  const block = args.block;
  // A withdraw or an outcome applies no revision, so files it carried would be kept with nothing to show them.
  if (Object.hasOwn(block, 'withdraw') || Object.hasOwn(block, 'outcome'))
    throw new AgentFileError('A review’s files go with a revision, not with a withdraw or an outcome. Send it without files.');
  if (block.type !== 'review') throw new AgentFileError('Only a review block carries files: images its Markdown shows. Send this block without files.');
  const { files: wanted, ...rest } = block;
  return { args: { ...args, block: rest }, ...(await storeReviewFiles(assets, wanted, read, String(rest.content ?? ''))) };
}

/**
 * Runs the tool a call’s review images go with, and settles them (#780, #828): kept when an item took them, and
 * removed from the blob store otherwise, so a call that refused, threw, or answered without showing them leaves no
 * blob behind. The tool says an item took them by setting given.held where it writes them onto the item
 * (server/block-show.mjs, server/blocks.mjs); its reply’s ok decides nothing. Once one did, the reply also names each
 * file that was skipped, and why (#2219).
 * @param {{ args: any, files?: any[], skipped?: SkippedFile[], more?: number, settle?: (keep: boolean) => Promise<void> }} app  what blockFiles gave, or an
 *   app’s data files, staged the same way (stageFiles, #1702)
 * @param {(given: { files?: any[], skipped?: SkippedFile[], held?: boolean }) => any} call  the tool, given the files
 */
export async function keptIfShown(app, call) {
  /** @type {{ files?: any[], skipped?: SkippedFile[], held?: boolean }} */
  const given = app.files ? { files: app.files, skipped: app.skipped, held: false } : {};
  try {
    const reply = await call(given);
    return given.held && app.skipped?.length ? { ...reply, message: `${reply.message}${skippedText(app.skipped, app.more ?? 0)}` } : reply;
  } finally {
    await app.settle?.(given.held === true);
  }
}

/**
 * A review item’s file by its name and SHA-256: one on the item’s current revision, or one an earlier revision had
 * (pastFiles), so a page still showing that revision can load it. Anything else is null, so the route can answer 404 without
 * saying whether the item exists. A published read: it serves what the person sees.
 * @param {import('./asset-service.mjs').Assets} assets @param {string} threadId @param {string} itemId @param {string} name @param {string} sha256
 * @returns {ReviewFile | null}
 */
function findReviewFile(assets, threadId, itemId, name, sha256) {
  const it = assets.store.item(threadId, itemId);
  if (it?.kind !== 'block' || it.block?.type !== 'review') return null;
  return [...(it.files ?? []), ...(it.pastFiles ?? [])].find((x) => x.name === name && x.sha256 === sha256) ?? null;
}

/**
 * The header that keeps a stored file to Postbox’s own page (#780, #820): a page on another site can’t embed it, as an
 * image or a no-cors request, to learn whether it loaded, its size or its timing. Every route that serves a stored
 * file’s bytes sends it (a file, an app’s data file, a review’s image, a command’s output), except /media/<name>.
 *
 * /media/<name> sends no Cross-Origin-Resource-Policy, by decision (#992). An app’s sandboxed frame loads its images
 * from there, and its origin is opaque: same-origin and same-site both refuse an opaque origin, so either would block
 * every app image, and cross-origin is what no header already means. Nor can the server tell the frame’s request from
 * another site’s: both come as Sec-Fetch-Site cross-site, mode no-cors, dest image (Firefox adds Origin: null, as any
 * sandboxed page does), measured in Chromium and Firefox. A token in the URL per frame would keep them apart, and was
 * declined: agents name these URLs in the code they write. So a site open in the same browser can embed a name it
 * guesses and learn whether the person’s media folder has that file, and its size (an image’s width and height, or a
 * load’s timing). It can’t read the bytes through any script API, since the route sends no open CORS header; but
 * without CORP the response does reach that site’s renderer process, so a speculative-execution read where site isolation is
 * weak can’t be ruled out. The folder holds what agents copy there to show in apps, and the route serves only files
 * inside it with an image’s extension (server/served-files.mjs).
 * Chromium’s Local Network Access checks also refuse a public site’s request to 127.0.0.1 unless the person allows it.
 */
export const SAME_ORIGIN_ONLY = Object.freeze({ 'cross-origin-resource-policy': 'same-origin' });

/**
 * The route’s answer for a review’s image (§4): its bytes, with /api/files’s headers for an inline image, plus
 * Cross-Origin-Resource-Policy: same-origin so a page on another site can’t embed it. Null for anything else.
 * @param {import('./asset-service.mjs').Assets} assets @param {string} threadId @param {string} itemId @param {string} name @param {string} sha256
 * @returns {Promise<{ bytes: Buffer, headers: Record<string, string> } | null>}
 */
export async function servedReviewFile(assets, threadId, itemId, name, sha256) {
  const found = findReviewFile(assets, threadId, itemId, name, sha256);
  if (!found || !assets.blobs) return null;
  const headers = {
    'content-type': found.type,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'",
    // FILE_NAME already allows only letters, digits and - _ . in a name; this keeps the header whole regardless.
    'content-disposition': `inline; filename="${found.name.replace(/[^\w.-]/g, '_')}"`,
    'cache-control': 'private, max-age=31536000, immutable',
    ...SAME_ORIGIN_ONLY,
  };
  const bytes = await assets.blobs.get(found.sha256).catch((e) => {
    if (e?.code === 'ENOENT') return null;
    throw e;
  });
  // A blob gone from the store is the same miss as any other (§4): the route’s 404, never a path in a 500.
  return bytes ? { bytes, headers } : null;
}

/**
 * The files an update leaves on the item: the given list, or the last revision’s when it names none, with every
 * file it replaces kept in pastFiles, once each by name and SHA-256, up to the newest reviewPastFiles.
 * @param {any} existing  the item @param {ReviewFile[] | undefined} given
 */
export function revisedFiles(existing, given) {
  const files = given ?? existing.files ?? [];
  const before = [...(existing.pastFiles ?? []), ...(given ? (existing.files ?? []) : [])];
  const seen = new Set();
  const pastFiles = before.filter((x) => {
    const k = `${x.name}\0${x.sha256}`;
    if (seen.has(k) || files.some((y) => y.name === x.name && y.sha256 === x.sha256)) return false;
    seen.add(k);
    return true;
  });
  // The newest replaced files only (REVIEW_IMAGES.reviewPastFiles), so the list stays bounded.
  return { files, pastFiles: pastFiles.slice(-REVIEW_IMAGES.reviewPastFiles) };
}
