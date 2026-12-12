// The random rooms' rule that a re-review is asked for (review-model.mjs): the starter of a thread the author addresses, or
// leaves addressed after a word from its starter, is asked at that update, or is owed it when the wake couldn't go.
import { PERSON } from '../shared/limits.mjs';
import { HANDLES } from './review-model-room.mjs';

/** How many times each has been asked to re-review, by author. @param {any} room @returns {Map<string, number>} */
export function timesAsked({ rt, ids }) {
  const times = (/** @type {string} */ h) => rt.delivery.inbox(ids[h]).filter((/** @type {any} */ e) => e.source === 'rereview').length;
  return new Map(HANDLES.map((h) => [`@${h}`, times(h)]));
}

/** After an update of the author's. @param {any} room @param {Map<string, string>} before  each thread's status @param {Map<string, number>} asked  timesAsked before it */
export function checkAsked(room, before, asked) {
  const now = timesAsked(room);
  for (const t of room.threads()) {
    const starter = t.comments[0].author;
    const due = t.status === 'addressed' && starter !== PERSON && (before.get(t.id) !== 'addressed' || room.spokeIn.has(t.id));
    if (due && now.get(starter) === asked.get(starter) && !room.item().unasked?.includes(starter.slice(1)))
      room.breaks('addressed is asked', `${starter}, for ${t.id}`);
    room.spokeIn.delete(t.id);
  }
}
