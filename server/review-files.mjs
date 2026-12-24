// A review block’s files (#780, #2219): pictures and videos an agent names for a review, read from its own folders as
// show_app’s data files are (server/agent-files.mjs), checked by their bytes, copied (review-copies.mjs) and kept on the
// item with each revision. The page loads one only by the item’s route, by its name and its copy’s id (review-file-route.mjs),
// never by a path in the content. One from before copies is in the blob store, by its SHA-256.

import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { updateKind } from '../shared/block-updates.mjs';
import { LIMITS, REVIEW_FILES, REVIEW_IMAGES, REVIEW_SKIPPED } from '../shared/limits.mjs';
import { carriesBlockFiles } from '../shared/remote-protocol.mjs';
import { AgentFileError, FILE_NAME, withAgentFile } from './agent-files.mjs';
import { updatedAs } from './block-changes.mjs';
import { newId } from './ids.mjs';
import { HEAD_BYTES, mediaInfo } from './media-check.mjs';
import { isWhole, placeAhead, stage, unstage } from './review-copies.mjs';
import { skippedFile, skippedText } from './review-skips.mjs';

/**
 * A review’s file as the item keeps it: copy is its copy’s id, or none for one in the blob store; moves is whether a
 * picture that can has more than one frame.
 * @typedef {{ name: string, ref: string|null, copy?: string, sha256: string, size: number, type: string, width?: number, height?: number, moves?: boolean }} ReviewFile
 */
/** @typedef {import('./review-copies.mjs').Staged} Staged */
/** @typedef {import('./review-skips.mjs').SkipCode} SkipCode */
/** @typedef {import('./review-skips.mjs').SkippedFile} SkippedFile */
/**
 * The files a show or an update carries for a review, and the copies made for them; a show’s item id, chosen with them
 * (blockFiles); held is set once its item took them.
 * @typedef {{ files?: ReviewFile[], staged?: Staged[], skipped?: SkippedFile[], itemId?: string, held?: boolean }} GivenFiles
 */
/**
 * Opens a file a call names and gives it to use, with check, what it is by its first bytes: from the agent’s folder here,
 * or a host’s base64 (server/remote/turns-tools.mjs).
 * @typedef {(f: any, what: string, use: (source: import('./review-copies.mjs').Source, check: typeof mediaInfo) => Promise<Taken>) => Promise<Taken>} Opens
 */
/** A file the review takes, with the copy made for it, or why it can’t. @typedef {{ file: ReviewFile, staged?: Staged } | { skip: SkipCode | { why: string } }} Taken */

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
 * Looks at the files a review names and copies the ones it can take, in the order sent: the first LIMITS.appFiles, each
 * by its name, its bytes and its size. One it can’t take is skipped, with why (#2219), and never fails the others. One
 * the review has already, unchanged, isn’t copied again.
 * @param {import('./asset-service.mjs').Assets} assets @param {unknown} wanted  [{ name?, path }] @param {Opens} opens
 * @param {{ content?: string, at?: { threadId: string, item: any } | null }} [review]  its draft, and the item it’s on, if it’s shown already
 * @returns {Promise<{ files: ReviewFile[], staged: Staged[], skipped: SkippedFile[], more: number, settle: (held: boolean) => Promise<void> }>}
 *   more: how many it skipped past the ones it lists (REVIEW_SKIPPED.files)
 */
export async function storeReviewFiles(assets, wanted, opens, { content = '', at = null } = {}) {
  if (!Array.isArray(wanted)) throw new AgentFileError('files is a list: [{ name?, path }].');
  if (!assets.store.dir) throw new AgentFileError('This Postbox can’t store files.');
  /** @type {ReviewFile[]} */
  const files = [];
  /** @type {Staged[]} */
  const staged = [];
  /** @type {SkippedFile[]} */
  const skipped = [];
  try {
    for (const f of wanted.slice(0, LIMITS.appFiles)) {
      const file = namedFile(f);
      const got = files.some((x) => x.name === file.name) ? { skip: /** @type {SkipCode} */ ('same-name') } : await takenFile(assets, file, f, opens, at);
      if ('skip' in got) skipped.push(skippedFile(file, got.skip, content));
      else files.push(got.file);
      if ('staged' in got && got.staged) staged.push(got.staged);
    }
  } catch (e) {
    await unstage(staged, false);
    throw e;
  }
  const past = wanted.slice(LIMITS.appFiles);
  const listed = past.slice(0, REVIEW_SKIPPED.files - skipped.length);
  for (const f of listed) skipped.push(skippedFile(namedFile(f), 'past', content));
  return { files, staged, skipped, more: past.length - listed.length, settle: (held) => unstage(staged, held) };
}

/** A file’s name and path as a call gives them: its own name, or its path’s last part. @param {any} f @returns {{ name: string, path: any }} */
function namedFile(f) {
  const path = typeof f === 'string' ? f : f?.path;
  return { name: typeof f?.name === 'string' && f.name ? f.name : basename(typeof path === 'string' ? path : ''), path };
}

/**
 * One file, kept as the review has it or copied, or why the review can’t take it.
 * @param {import('./asset-service.mjs').Assets} assets @param {{ name: string, path: unknown }} file @param {any} f  the file as the call gave it
 * @param {Opens} opens @param {{ threadId: string, item: any } | null} at @returns {Promise<Taken>}
 */
async function takenFile(assets, { name, path }, f, opens, at) {
  if (typeof path !== 'string' || !path.trim()) return { skip: 'no-path' };
  if (!FILE_NAME.test(name)) return { skip: 'name' };
  try {
    return await opens(f, `the file “${name}”`, async (source, check) => {
      const info = lookedAt(await headOf(source), source.size, check);
      if ('why' in info) return { skip: info };
      const file = { name, ref: keptRef(path), size: source.size, ...info };
      const had = await hadAlready(source, file, at);
      if (had && at && (await isWhole(assets, at.threadId, at.item.id, had)))
        return { file: { ...file, ...(had.copy ? { copy: had.copy } : {}), sha256: had.sha256 } };
      // A lost copy goes back under its own id, so whatever names it finds it. One from the blob store gets its first.
      const { sha256, staged } = await stage(assets.store, source, { copy: had?.copy, statfs: assets.statfs });
      return { file: { ...file, copy: staged.copy, sha256 }, staged };
    });
  } catch (e) {
    if (e instanceof AgentFileError && e.code) return { skip: e.code };
    // The system refused to open or read it, and its message names the path. Anything else is a bug, and is thrown.
    if (e instanceof Error && 'syscall' in e) return { skip: 'unopened' };
    throw e;
  }
}

/** The start of a file, as much as tells what it is. @param {import('./review-copies.mjs').Source} source */
async function headOf(source) {
  const parts = [];
  let length = 0;
  for await (const chunk of source.chunks()) {
    parts.push(Buffer.from(chunk.subarray(0, HEAD_BYTES - length)));
    length += chunk.length;
    if (length >= HEAD_BYTES) break;
  }
  return Buffer.concat(parts);
}

/** What a file is by its start, or why a review can’t take it. @param {Buffer} head @param {number} size @param {typeof mediaInfo} check @returns {import('./media-check.mjs').MediaInfo | { why: string }} */
function lookedAt(head, size, check) {
  try {
    return check(head, size);
  } catch (e) {
    const { code = '', message } = /** @type {Error & { code?: string }} */ (e);
    if (['not-an-image', 'not-media'].includes(code)) return { why: `${message} Send one of those instead.` };
    // The check’s other refusals already say what to send. Any other error is a bug, and never a file’s reason.
    if (['unreadable', 'too-large', 'host-video'].includes(code)) return { why: message };
    throw e;
  }
}

/**
 * The file of this name and these bytes the review has, now or replaced, or undefined. Only a file as long as one it has
 * is read for it, and the room to copy one it has is never asked for.
 * @param {import('./review-copies.mjs').Source} source @param {{ name: string, size: number }} file @param {{ item: any } | null} at
 * @returns {Promise<ReviewFile | undefined>}
 */
async function hadAlready(source, { name, size }, at) {
  const alike = [...(at?.item.files ?? []), ...(at?.item.pastFiles ?? [])].filter((x) => x.name === name && x.size === size);
  if (!alike.length) return undefined;
  const hash = createHash('sha256');
  for await (const chunk of source.chunks()) hash.update(chunk);
  const sha256 = hash.digest('hex');
  return alike.find((x) => x.sha256 === sha256);
}

const CHUNK = 1024 * 1024;

/**
 * How an agent on this computer’s review files are opened: each from its folders, checked as agentFile checks it, and
 * read a piece at a time. @param {import('./asset-service.mjs').Assets} assets @param {string} sessionId @returns {Opens}
 */
const fromFolders = (assets, sessionId) => (f, what, use) =>
  withAgentFile(assets, sessionId, typeof f === 'string' ? f : f?.path, REVIEW_FILES.fileBytes, what, (fh, st) => use(openSource(fh, st), mediaInfo)).catch(
    (e) => {
      // A host sends 'over' for its own, smaller limit.
      throw e instanceof AgentFileError && e.code === 'over' ? new AgentFileError(e.message, 'too-big') : e;
    },
  );

/** An open file to copy, by its size and times as it was opened. @param {import('node:fs/promises').FileHandle} fh @param {import('node:fs').BigIntStats} st @returns {import('./review-copies.mjs').Source} */
function openSource(fh, st) {
  return {
    size: Number(st.size),
    async *chunks() {
      const buf = Buffer.allocUnsafe(CHUNK);
      for (let at = 0; ; ) {
        const { bytesRead } = await fh.read(buf, 0, CHUNK, at);
        if (!bytesRead) return;
        yield buf.subarray(0, bytesRead);
        at += bytesRead;
      }
    },
    async unchanged() {
      const now = await fh.stat({ bigint: true });
      return now.size === st.size && now.mtimeNs === st.mtimeNs && now.ctimeNs === st.ctimeNs;
    },
  };
}

/**
 * show_block and update_block as an agent calls them (#780): a review block’s files are read and stored here, and
 * the block goes on without them, so the catalog sees only what it validates. Any other tool, or a block with no
 * files, passes as it came. threadId is the thread the call’s turn speaks in, the session’s own if it’s left out; opens
 * is how a file is had: the agent’s folders over MCP, or a host’s base64 for a remote turn, which only that path passes.
 * @param {import('./asset-service.mjs').Assets} assets @param {string} sessionId @param {string} name  the tool @param {any} args
 * @param {{ threadId?: string, opens?: Opens }} [call]
 * @returns {Promise<{ args: any, more?: number, settle?: (held: boolean) => Promise<void> } & GivenFiles>}
 */
export async function blockFiles(assets, sessionId, name, args, { threadId, opens = fromFolders(assets, sessionId) } = {}) {
  if (!carriesBlockFiles(name, args)) return { args };
  const { files: wanted, ...rest } = args.block;
  // None of these makes a revision, so files with one would be kept with nothing to show them, or dropped without a word.
  if (Object.hasOwn(rest, 'withdraw') || Object.hasOwn(rest, 'outcome') || (name === 'update_block' && updateKind(rest) === 'threads'))
    throw new AgentFileError(
      'A review’s files go with a revision, not with a withdraw, an outcome or threads alone. Send the whole block with them, or this without files.',
    );
  if (rest.type !== 'review')
    throw new AgentFileError('Only a review block carries files: pictures and videos its Markdown shows. Send this block without files.');
  const at = name === 'update_block' ? shownAt(assets, sessionId, String(rest.id ?? ''), threadId) : null;
  const stored = await storeReviewFiles(assets, wanted, opens, { content: String(rest.content ?? ''), at });
  // The copies go in the folder of the item that will name them, before the call’s tick (#2602): an update’s review, or
  // the item a show will add, whose id is chosen here.
  const itemId = at?.item.id ?? (name === 'show_block' ? newId('it') : null);
  const where = at?.threadId ?? threadId ?? assets.sessions.get(sessionId).threadId;
  // A fault while placing them isn’t the call’s to keep: its copies go with it.
  if (itemId) await placeAhead(assets.store, where, itemId, stored.staged).catch((e) => stored.settle(false).then(() => Promise.reject(e)));
  return { args: { ...args, block: rest }, ...stored, ...(at ? {} : { itemId }) };
}

/** The review an update is to, with the thread it’s in, or null. @param {import('./asset-service.mjs').Assets} assets @param {string} sessionId @param {string} id @param {string} [threadId] */
function shownAt(assets, sessionId, id, threadId) {
  const se = assets.sessions.get(sessionId);
  const { where, existing } = updatedAs(assets, sessionId, id, threadId ?? se.threadId, se);
  return existing ? { threadId: where, item: existing } : null;
}

/**
 * Runs the tool a call’s review files go with, and settles them (#780, #828): kept when an item took them, and
 * removed otherwise, so a call that refused, threw, or answered without showing them leaves nothing behind. The tool says an item took them by setting given.held where it writes them onto the item
 * (server/block-show.mjs, server/blocks.mjs); its reply’s ok decides nothing. Once one did, the reply also names each
 * file that was skipped, and why (#2219).
 * @param {{ args: any, files?: any[], staged?: Staged[], skipped?: SkippedFile[], itemId?: string | null, more?: number, settle?: (keep: boolean) => Promise<void> }} app  what blockFiles gave, or an
 *   app’s data files, staged the same way (stageFiles, #1702)
 * @param {(given: { files?: any[], staged?: Staged[], skipped?: SkippedFile[], held?: boolean }) => any} call  the tool, given the files
 */
export async function keptIfShown(app, call) {
  /** @type {{ files?: any[], staged?: Staged[], skipped?: SkippedFile[], itemId?: string, held?: boolean }} */
  const given = app.files ? { files: app.files, staged: app.staged, skipped: app.skipped, ...(app.itemId ? { itemId: app.itemId } : {}), held: false } : {};
  try {
    const reply = await call(given);
    return given.held && app.skipped?.length ? { ...reply, message: `${reply.message}${skippedText(app.skipped, app.more ?? 0)}` } : reply;
  } finally {
    await app.settle?.(given.held === true);
  }
}

/**
 * A review item’s file: one on the item’s current revision, or one an earlier revision had (pastFiles), so a page still
 * showing that revision can load it. Anything else is null, so the route can answer 404 without saying whether the item
 * exists. A published read: it serves what the person sees.
 * @param {import('./asset-service.mjs').Assets} assets @param {string} threadId @param {string} itemId @param {(file: ReviewFile) => boolean} is
 * @returns {ReviewFile | null}
 */
export function findReviewFile(assets, threadId, itemId, is) {
  const it = assets.store.item(threadId, itemId);
  if (it?.kind !== 'block' || it.block?.type !== 'review') return null;
  return [...(it.files ?? []), ...(it.pastFiles ?? [])].find(is) ?? null;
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
 * The headers of a review’s file (§4): /api/files’s for an inline image, kept to Postbox’s own page. An SVG opened by its
 * address could run its script there, so it downloads instead (#2219). @param {ReviewFile} file
 */
export const reviewFileHeaders = (file) => ({
  'content-type': file.type,
  'x-content-type-options': 'nosniff',
  'content-security-policy': "sandbox; default-src 'none'",
  // FILE_NAME already allows only letters, digits and - _ . in a name; this keeps the header whole regardless.
  'content-disposition': `${file.type === 'image/svg+xml' ? 'attachment' : 'inline'}; filename="${file.name.replace(/[^\w.-]/g, '_')}"`,
  'cache-control': 'private, max-age=31536000, immutable',
  ...SAME_ORIGIN_ONLY,
});

/**
 * The route’s answer for a review’s image from before copies, in the blob store (#780, §4). Null for anything else.
 * @param {import('./asset-service.mjs').Assets} assets @param {string} threadId @param {string} itemId @param {string} name @param {string} sha256
 * @returns {Promise<{ bytes: Buffer, headers: Record<string, string> } | null>}
 */
export async function servedReviewFile(assets, threadId, itemId, name, sha256) {
  const found = findReviewFile(assets, threadId, itemId, (x) => x.name === name && x.sha256 === sha256 && !x.copy);
  if (!found || !assets.blobs) return null;
  const bytes = await assets.blobs.get(found.sha256).catch((e) => {
    if (e?.code === 'ENOENT') return null;
    throw e;
  });
  // A blob gone from the store is the same miss as any other (§4): the route’s 404, never a path in a 500.
  return bytes ? { bytes, headers: reviewFileHeaders(found) } : null;
}

/** Whether two lists of files show the person the same: each file’s name, the path the draft can name it by, and its bytes. @param {ReviewFile[]} a @param {ReviewFile[]} b */
export const sameFiles = (a, b) => a.length === b.length && a.every((x, i) => ['name', 'ref', 'sha256'].every((k) => x[k] === b[i][k]));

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
