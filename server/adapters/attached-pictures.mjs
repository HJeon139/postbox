// The pictures attached to a turn’s message, the person’s and agents’ opened ones, as image parts of it (#2896), for a backend that takes them so
// (capabilities.promptImages: 'parts', Claude Code), here and on a host. server/message-pictures.mjs chooses them
// (message.attachedPictures). The message’s text names each file’s path too, so one left out is still there to open.

import { REVIEW_PICTURES } from '../../shared/limits.mjs';
import { MODEL_IMAGE_TYPES } from '../../shared/remote-protocol-parts.mjs';
import { imageInfo } from '../image-check.mjs';
import { verifiedSync } from '../review-picture-bytes.mjs';
import { pictureParts, showsPictures } from './turn-pictures.mjs';

/** A picture attached to a message: its name, what its upload recorded, where its bytes are, and whether an agent opened it (../opened-pictures.mjs). @typedef {{ name: string, type: string, size: number, sha256: string, path: string, opened?: boolean }} AttachedPicture */
/** A card as Postbox drew it (../card-pictures.mjs), held in memory: its bytes, and what’s said before it. @typedef {{ name: string, type: string, size: number, data: Buffer, says: string }} DrawnPicture */

/**
 * What a model takes of these bytes, or null: an upload’s type is its browser’s word, so its header decides, and one a
 * model refuses would fail the whole turn. @param {Buffer | null} bytes
 */
export function modelImageType(bytes) {
  if (!bytes) return null;
  try {
    const { type, width, height } = imageInfo(bytes);
    return MODEL_IMAGE_TYPES.includes(type) && Math.max(width, height) <= REVIEW_PICTURES.side ? type : null;
  } catch {
    return null; // not a picture, or one whose size can’t be read: it stays a file
  }
}

/** @param {any} message @returns {(AttachedPicture | DrawnPicture)[]} */
const attachedOf = (message) => message?.attachedPictures ?? [];

/** Whether the message carries pictures as parts of it: a review’s, or attached ones. @param {any} message */
export const showsParts = (message) => showsPictures(message) || attachedOf(message).length > 0;

/** The message’s pictures as Claude’s content parts, each after its name: the attached ones, then a review’s. @param {any} message @returns {any[]} */
export const messageParts = (message) => [
  ...attachedOf(message).flatMap((p) => {
    const bytes = 'data' in p ? p.data : verifiedSync(p.path, p);
    const type = modelImageType(bytes);
    if (!bytes || !type) return [];
    return [
      { type: 'text', text: 'says' in p ? p.says : `Picture ${p.name}, attached to the message:` },
      { type: 'image', source: { type: 'base64', media_type: type, data: bytes.toString('base64') } },
    ];
  }),
  ...pictureParts(message),
];
