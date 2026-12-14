// The random rooms' rule that a re-review is asked for (review-model.mjs): the starter of a thread the author addresses, or
// leaves addressed after a word from its starter, is asked at that update, or is owed it when the wake couldn't go.
import { PERSON } from '../shared/limits.mjs';
import { HANDLES } from './review-model-room.mjs';

/** How many times each has been asked to re-review, by author. @param {any} room @returns {Map<string, number>} */
export function timesAsked({ rt, ids }) {
  const times = (/** @type {string} */ h) => rt.delivery.inbox(ids[h]).filter((/** @type {any} */ e) => e.source === 'rereview').length;
  return new Map(HANDLES.map((h) => [`@${h}`, times(h)]));
}

/**
 * After an update of the author's. A starter's word in its addressed thread is answered by the author's there, or by a revision.
 * @param {any} room @param {{ statuses: Map<string, string>, said: Map<string, number>, revision: number, asked: Map<string, number>, block: string, owed: boolean }} before
 *   said: how many comments each thread had; asked: timesAsked; owed: whether a wake that didn't go is still to be sent
 */
export function checkAsked(room, { statuses, said, revision, asked, block, owed }) {
  const now = timesAsked(room);
  const changed = JSON.stringify(room.item().block) !== block;
  if (!changed && !owed && HANDLES.some((h) => now.get(`@${h}`) !== asked.get(`@${h}`)))
    room.breaks('no empty turn', 'asked by an update that changed nothing');
  for (const t of room.threads()) {
    const starter = t.comments[0].author;
    const answered = t.comments.length > (said.get(t.id) ?? 0) || room.item().revision !== revision;
    const due = t.status === 'addressed' && starter !== PERSON && (statuses.get(t.id) !== 'addressed' || (room.spokeIn.has(t.id) && answered));
    if (due && now.get(starter) === asked.get(starter) && !room.item().unasked?.includes(starter.slice(1)))
      room.breaks('addressed is asked', `${starter}, for ${t.id}`);
    if (answered || t.status !== 'addressed') room.spokeIn.delete(t.id);
  }
}
