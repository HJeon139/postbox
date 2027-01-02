// How a message’s attachments read to an agent, in its history and read tools (item-lines.mjs).

import { MODEL_IMAGE_TYPES } from '../shared/remote-protocol-parts.mjs';
import { answersWithImages, pictureOpener } from './adapters/tool-pictures.mjs';
import { uploadNote } from './message-attachments.mjs';

/**
 * A message’s attachments, for the agent reading it (#671). A local agent gets the path it can open, as the turn the
 * message was sent to gives it (guide.mjs’s formatBody); one on a remote host gets their names, since only that turn
 * copies them there (remote/attachments.mjs). With no reader, the names alone.
 * @param {import('./memory-service.mjs').Memory} memory @param {any[] | undefined} list @param {any} reader  the session reading it, or null @param {string} id  the message’s
 */
export function attachedText(memory, list, reader, id) {
  if (!list?.length) return '';
  const remote = Boolean(reader && memory.placement?.hostOf(memory.personas.forSession(reader)));
  const names = list.map((a) => {
    const name = a.name ?? a.path;
    const where = reader && !remote ? memory.assets.attachmentPath(reader.threadId, a) : null;
    return `${where ? `${name} at ${where}` : name}${uploadNote(a)}`;
  });
  return ` [attached: ${names.join(', ')}]${howToSee(memory, list, reader, { remote, id })}`;
}

/**
 * What an agent reading an earlier message does to see its files (#2896): read_message gives the pictures to a backend
 * that sees a tool’s images, with no permission card, and on a host nothing opens the rest.
 * @param {import('./memory-service.mjs').Memory} memory @param {any[]} list @param {any} reader @param {{ remote: boolean, id: string }} o
 */
function howToSee(memory, list, reader, { remote, id }) {
  const caps = reader && memory.placement?.adapters?.get(memory.personas.forSession(reader)?.backend)?.capabilities;
  const sees = reader && answersWithImages(caps, { remote });
  // By the upload Postbox stored: one that failed has none, and read_message has no picture of it to give.
  const stored = (/** @type {any} */ a) => memory.store.state.files?.[a.fileId];
  const all = list.filter((a) => stored(a)?.sha256 && MODEL_IMAGE_TYPES.includes(stored(a).type)).length;
  // At the path its line gives.
  if (caps?.scriptsTools && !remote) return all ? ` Open ${all === 1 ? 'the picture' : 'each picture'} with ${pictureOpener(caps)} to see it.` : '';
  const pictures = sees ? all : 0;
  const see = pictures ? ` read_message { id: "${id}" } shows you the ${pictures === 1 ? 'picture' : 'pictures'}.` : '';
  // The person has no other copy of one an agent opened (opened-pictures.mjs).
  const theirs = list.some((a) => !a.opened);
  if (!remote || pictures === list.length || !theirs) return see;
  return `${see} Your host can’t open ${pictures ? 'the other files' : 'attachments from earlier messages yet'}: ask the person to paste what you need.`;
}
