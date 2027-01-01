// What a review’s line in a turn, or in read_conversation, says of its pictures: the line gives the review’s Markdown,
// where a picture is only its name (designs/architecture/review-pictures.md, “A review’s line in a turn”).

import { owes } from '../shared/review-states.mjs';
import { openAsk } from './review-picture-record.mjs';

/**
 * That a review’s pictures are only named here, with the read that gives them; or '' for one with none, its author,
 * or a reader whose turn carries them: one that owes the review its word, or whose read asked for them.
 * @param {any} store @param {any} it  a block’s item @param {any} reader  the session reading it, or null
 */
export function namedOnly(store, it, reader) {
  if (!reader || it.block?.type !== 'review' || it.sessionId === reader.id) return '';
  const names = (it.files ?? []).filter((/** @type {any} */ f) => String(f.type ?? '').startsWith('image/')).map((/** @type {any} */ f) => String(f.name));
  if (!names.length || owes(it, reader.personaId) || openAsk(store.pending.session(reader.id) ?? reader, it.id)) return '';
  const [what, them, show] = names.length > 1 ? [`this review’s ${names.length} pictures`, 'them', 'they show'] : [names[0], 'it', 'it shows'];
  return `\n\n[Postbox] You have only the name of ${what} here. read_message { id: "${it.id}" } gives ${them} to you, or a file to open. Look at ${them} before you judge ${them} or say what ${show}.`;
}
