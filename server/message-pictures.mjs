// The pictures attached to a message, for the agents that read it (#2896; designs/architecture/assets.md, “Attached
// pictures”): the person’s, and those an agent opened (opened-pictures.mjs). They come with the turn the message starts,
// and from read_message on an earlier one. A review’s own, with what each reviewer had, are review-pictures.mjs’s.

import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { attachedPicturesLine, MODEL_IMAGE_TYPES } from '../shared/remote-protocol-parts.mjs';
import { modelImageType } from './adapters/attached-pictures.mjs';
import { answersWithImages } from './adapters/tool-pictures.mjs';
import { READ_ITEM } from './read-message.mjs';
import { verifiedBytes } from './review-picture-bytes.mjs';
import { withReviewPictures } from './review-picture-reads.mjs';
import { roomFor } from './review-picture-room.mjs';
import { asIs } from './review-pictures.mjs';

/** @typedef {import('./adapters/attached-pictures.mjs').AttachedPicture} AttachedPicture */

/**
 * The uploads among these attachments that are pictures of a kind models take, by what Postbox stored of each, once
 * each: the person’s first, then those an agent opened (`opened`).
 * @param {any} assets @param {string} threadId @param {any[] | undefined} list @returns {AttachedPicture[]}
 */
export function picturesAmong(assets, threadId, list) {
  const found = (list ?? []).flatMap((a) => {
    const f = a?.kind === 'file' && a.fileId ? assets.store.state.files?.[a.fileId] : null;
    if (!f?.sha256 || !MODEL_IMAGE_TYPES.includes(f.type)) return [];
    const path = assets.attachmentPath(threadId, a);
    return path ? [{ name: String(a.name ?? f.name), type: f.type, size: f.size, sha256: f.sha256, path, ...(a.opened ? { opened: true } : {}) }] : [];
  });
  found.sort((a, b) => Number(Boolean(a.opened)) - Number(Boolean(b.opened)));
  return named(found.filter((p, i) => found.findIndex((x) => x.sha256 === p.sha256) === i));
}

/** The longest name a picture goes by, under what a host’s reply takes of one (remote-protocol-parts.mjs, checkImages). */
const NAME_MAX = 180;

/**
 * Each picture under a name no other of its message has, as a read is asked for them by name: pasted ones are often all
 * image.png, and become image.png, image.png (2), and so on. @param {AttachedPicture[]} list
 */
function named(list) {
  const taken = new Set();
  return list.map((p) => {
    const base = p.name.replace(/\s+/g, ' ').slice(0, NAME_MAX);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} (${n})`;
    taken.add(name);
    return { ...p, name };
  });
}

/** Those that fit, in order, and the rest. @param {AttachedPicture[]} list @param {{ count: number, bytes: number }} room */
function fitted(list, room) {
  const given = /** @type {AttachedPicture[]} */ ([]);
  const left = /** @type {AttachedPicture[]} */ ([]);
  let { count, bytes } = room;
  for (const p of list) {
    if (count <= 0 || p.size > bytes) left.push(p);
    else {
      given.push(p);
      count -= 1;
      bytes -= p.size;
    }
  }
  return { given, left };
}

/** The pictures attached to what a turn delivers, its queued messages too, for a backend that takes parts; else none. @param {any} rt @param {any} turn @param {any} message @param {any} adapter */
function attachedTo(rt, turn, message, adapter) {
  if (adapter?.capabilities?.promptImages !== 'parts' || asIs(turn, message)) return [];
  const sent = [message, ...(Array.isArray(message.messages) ? message.messages : [])];
  return picturesAmong(
    rt.assets,
    turn.threadId,
    sent.flatMap((m) => (Array.isArray(m?.attachments) ? m.attachments : [])),
  );
}

/**
 * The turn’s message with the person’s pictures it carries (attachedPictures), or the message itself, at once, with
 * none. They go before a review’s, which get what room is left (roomFor). @param {any} rt @param {any} turn
 * @param {any} message @param {(a: any) => string | null} pathOf @param {{ adapter: any, hostId: string | null }} o
 */
export const withAttachedPictures = (rt, turn, message, pathOf, o) => withPictures(rt, turn, message, pathOf, { ...o, opened: false });

/** The same, with the pictures agents opened, in the room the person’s and a review’s leave. @type {typeof withAttachedPictures} */
export const withOpenedPictures = (rt, turn, message, pathOf, o) => withPictures(rt, turn, message, pathOf, { ...o, opened: true });

/** @param {any} rt @param {any} turn @param {any} message @param {(a: any) => string | null} pathOf @param {{ adapter: any, hostId: string | null, opened: boolean }} o */
function withPictures(rt, turn, message, pathOf, { adapter, hostId, opened }) {
  const list = attachedTo(rt, turn, message, adapter).filter((p) => Boolean(p.opened) === opened);
  if (!list.length) return message;
  return roomFor(message, pathOf, { remote: Boolean(hostId), as: 'parts' }).then((room) => {
    turn.abort?.signal.throwIfAborted();
    const { given } = fitted(list, room);
    return given.length ? { ...message, attachedPictures: [...(message.attachedPictures ?? []), ...given] } : message;
  });
}

/**
 * read_message’s answer with the pictures of what it read: a review’s (withReviewPictures), or those
 * attached to the message. @param {any} rt @param {any} se @param {any} turn @param {any} args @param {any} answer
 * @param {{ hostImages?: boolean }} o  hostImages: the call came from a host whose daemon and shim carry a tool’s images
 */
export function withReadPictures(rt, se, turn, args, answer, o) {
  const at = answer?.[READ_ITEM];
  return at && at.item.block?.type !== 'review' ? withMessagePictures(rt, se, turn, args, answer, o) : withReviewPictures(rt, se, turn, args, answer, o);
}

/** The read of a message (withReadPictures). A later page gives none: its first did. @param {any} rt @param {any} se @param {any} turn @param {any} args @param {any} answer @param {{ hostImages?: boolean }} o */
async function withMessagePictures(rt, se, turn, args, answer, { hostImages }) {
  const { threadId, item } = answer[READ_ITEM];
  const wanted = args?.pictures;
  if (wanted !== undefined && !(Array.isArray(wanted) && wanted.length && wanted.every((n) => typeof n === 'string')))
    return { ok: false, message: 'pictures takes the names of the message’s pictures, such as ["mock.png"].' };
  const all = args?.from ? [] : picturesAmong(rt.assets, threadId, item.attachments);
  if (!all.length) return answer;
  const say = (/** @type {string[]} */ lines, /** @type {any} */ extra = {}) => ({ ...answer, message: [answer.message, ...lines].join('\n\n'), ...extra });
  const unknown = (wanted ?? []).filter((/** @type {string} */ n) => !all.some((p) => p.name === n));
  if (unknown.length)
    return say([
      `[Postbox] This message has no picture named ${unknown.map((/** @type {string} */ n) => `“${n}”`).join(', ')}, so this read gives none. Its pictures are: ${all.map((p) => p.name).join(', ')}.`,
    ]);
  // Any other backend opens the file at the path the text gives.
  if (!answersWithImages(rt.adapters.get(rt.personas.forSession(se)?.backend)?.capabilities, { remote: Boolean(turn?.remote) })) return answer;
  if (turn?.remote && !hostImages)
    return say(['[Postbox] This read can’t carry its pictures: Postbox on your host didn’t say it takes pictures in a tool’s answer for this call.']);
  const { given, left } = fitted(wanted ? all.filter((p) => wanted.includes(p.name)) : all, REVIEW_PICTURES);
  return say(...(await asImages(item.id, given, left)));
}

/**
 * What a read says of a message’s pictures, and the images it gives: one whose file can’t be read as it was stored, or
 * that no model takes, is named for what it is. @param {string} id @param {AttachedPicture[]} given @param {AttachedPicture[]} left
 * @returns {Promise<[string[], any]>}
 */
async function asImages(id, given, left) {
  const images = [];
  const gone = [];
  const refused = [];
  for (const p of given) {
    const bytes = await verifiedBytes(p.path, p).catch(() => null);
    const mimeType = modelImageType(bytes);
    if (bytes && mimeType) images.push({ name: p.name, mimeType, data: bytes.toString('base64') });
    else (bytes ? refused : gone).push(p.name);
  }
  const later = left.filter((p) => p.size <= REVIEW_PICTURES.bytes).map((p) => p.name);
  const large = left.filter((p) => p.size > REVIEW_PICTURES.bytes).map((p) => p.name);
  const lines = [
    ...(images.length ? [attachedPicturesLine(images.map((i) => i.name))] : []),
    ...(later.length
      ? [`[Postbox] Not here, past what one read carries: ${later.join(', ')}. read_message { id: "${id}", pictures: ${JSON.stringify(later)} } gives them.`]
      : []),
    ...(large.length ? [`[Postbox] Larger than any read carries: ${large.join(', ')}.`] : []),
    ...(refused.length ? [`[Postbox] Not a picture a model can take, so still only a file: ${refused.join(', ')}.`] : []),
    ...(gone.length
      ? [`[Postbox] These couldn’t be read from Postbox’s store: ${gone.join(', ')}. Ask the person to attach them again if you need them.`]
      : []),
  ];
  return [lines, images.length ? { images } : {}];
}
