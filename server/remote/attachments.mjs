// A message’s attachments on a turn that runs on a remote host (#120): each file goes with the turn’s start, and the
// message names its copy in the host turn’s folder (designs/architecture/adapters.md, “The adapter interface”). The
// runtime reads them here before anything is asked of the host, so a message over one of the protocol’s limits
// (REMOTE_LIMITS.attachments, attachmentBytes, attachmentsBytes) is refused before the turn starts, saying which: a
// file is never dropped on the way.

import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { REMOTE_LIMITS } from '../../shared/remote-protocol.mjs';
import { missed } from '../adapters/turn-pictures.mjs';
import { extensionOf } from '../attachment-extension.mjs';
import { verifiedBytes } from '../review-picture-files.mjs';

/**
 * One attachment as a remote turn carries it: `of` is the message’s attachment object itself, which formatMessage’s
 * pathOf is given; `name` is the plain name it has on the host; `base64` its bytes.
 * @typedef {{ of: any, name: string, base64: string }} RemoteAttachment
 */

const MiB = 1024 * 1024;
/** A size such as 3 MB or 3.5 MB, rounded up, so a file just over a limit never reads as the limit. @param {number} n */
const mb = (n) => `${Math.ceil((n / MiB) * 10) / 10} MB`;

/** What the person called an attachment: an upload’s name, or a project file’s path; a review’s picture, its file’s name. @param {any} a */
function shownName(a) {
  if (a?.kind === 'project-file') return String(a.path ?? 'file');
  return String((a?.kind === 'review-picture' ? a.file : a?.name) ?? 'file');
}

/**
 * The plain name an attachment has on the host (shared/remote-protocol-checks.mjs’s FILE_RE, at most 64 characters):
 * its number in the message, then its own name with anything but letters, digits, . _ and - made _, keeping its
 * extension when it has to be cut. The number keeps two files of the same name apart.
 * @param {any} a @param {number} i  its place among the files carried
 */
export function hostName(a, i) {
  const prefix = `${i + 1}-`;
  const clean =
    basename(shownName(a))
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/\.{2,}/g, '.') || 'file';
  const own = /\.[A-Za-z0-9]{1,12}$/.exec(clean)?.[0] ?? '';
  // An image’s type names its extension when its name has none, as here (server/attachment-extension.mjs, #1307).
  const ext = own || (a?.kind === 'file' ? extensionOf(a) : '');
  const stem = clean.slice(0, clean.length - own.length).slice(0, 64 - prefix.length - ext.length);
  return `${prefix}${stem}${ext}`.replace(/\.{2,}/g, '.');
}

/** Why a file is over the one-file limit. @param {any} a @param {number} n  its bytes */
const tooBig = (a, n) =>
  new Error(
    `“${shownName(a)}” is ${mb(n)}, and a file sent to an agent on a host can be at most ${mb(REMOTE_LIMITS.attachmentBytes)}. Send a smaller file, or copy it to the host and give the agent its path there.`,
  );

/** One attachment’s bytes; one over the one-file limit is refused before it’s read. @param {any} a @param {string} path */
async function readOne(a, path) {
  // Node’s words name the file’s path on this computer, and the turn’s reply keeps them (#732): its code says why.
  /** @param {any} e @returns {never} */
  const unread = (e) => {
    throw new Error(
      `Couldn’t read “${shownName(a)}” to send it to the host: ${e?.code ?? 'it failed'} on this computer. Attach it again, or copy it to the host and give the agent its path there.`,
    );
  };
  const { size } = await stat(path).catch(unread);
  if (size > REMOTE_LIMITS.attachmentBytes) throw tooBig(a, size);
  const bytes = await readFile(path).catch(unread);
  // A file that grew since stat is measured again.
  if (bytes.length > REMOTE_LIMITS.attachmentBytes) throw tooBig(a, bytes.length);
  return bytes;
}

/**
 * The attachments a remote turn carries, read from where they are on this computer (ctx.pathOf: the blob store, or the
 * project’s folder), and the pictures of the reviews it asks the agent to review (server/review-pictures.mjs, #2581),
 * which keep within what’s left of these limits, unless their bytes go in the message. One with no path here has nothing to carry, and the message names it
 * without one, as on this computer. Throws, naming the limit, for a message over one of them.
 * @param {any} message @param {(a: any) => string | null} [pathOf]
 * @returns {Promise<RemoteAttachment[]>}
 */
export async function carryAttachments(message, pathOf = () => null) {
  // Pictures whose bytes go in the message itself (turn-pictures.mjs, Claude Code’s) aren’t sent a second time.
  const pictures = message?.pictures?.as === 'parts' ? [] : (message?.pictures?.given ?? []);
  const sent = [...(Array.isArray(message?.attachments) ? message.attachments : []), ...pictures];
  // A review’s picture with no path here (its review changed since the handoff) is missing, so the prompt says so.
  for (const p of pictures) if (!pathOf(p)) missed(message.pictures, p);
  const all = sent.map((a) => ({ a, path: pathOf(a) })).filter((x) => x.path);
  const room = REMOTE_LIMITS.attachments - all.filter((x) => !x.a?.opened).length;
  const opened = all.filter((x) => x.a?.opened).slice(0, Math.max(0, room));
  const found = all.filter((x) => !x.a?.opened).concat(opened);
  if (found.length > REMOTE_LIMITS.attachments)
    throw new Error(
      `This message has ${found.length} files attached, and one message to an agent on a host can carry at most ${REMOTE_LIMITS.attachments}. Send them in more than one message.`,
    );
  /** @type {RemoteAttachment[]} */
  const out = [];
  let total = 0;
  for (const [i, { a, path }] of found.entries()) {
    // One Postbox put on an agent’s reply (opened-pictures.mjs) never stops a message: past the limits it’s left out.
    if (a?.opened && total + (a.size ?? Number.POSITIVE_INFINITY) > REMOTE_LIMITS.attachmentsBytes) continue;
    // A review’s picture is read as every reader of one reads it, checked against its size and hash; one gone or changed
    // since it was fitted isn’t sent, and its turn doesn’t count it as had, so the next turn carries it.
    const bytes = a?.kind === 'review-picture' ? await verifiedBytes(/** @type {string} */ (path), a) : await readOne(a, /** @type {string} */ (path));
    if (!bytes) {
      missed(message.pictures, a);
      continue;
    }
    total += bytes.length;
    if (total > REMOTE_LIMITS.attachmentsBytes)
      throw new Error(
        `The files attached to this message come to over ${mb(REMOTE_LIMITS.attachmentsBytes)}, the most one message to an agent on a host can carry. Send them in more than one message, or copy them to the host and give the agent their paths there.`,
      );
    out.push({ of: a, name: hostName(a, i), base64: bytes.toString('base64') });
  }
  return out;
}
