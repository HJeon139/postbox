// What a session’s agent has had of a review’s pictures (#2581; review-pictures.mjs’s header is the design): the
// backend conversation they went into (scopeOf), what reached it, or its running turn holds or read (gotOf), and what a
// read in that turn returned (picturesRead). Every turn and read asks these; moved here from review-pictures.mjs.

import { deliveredOf, heldNames, missingOf, recordOf } from './review-picture-record.mjs';

/** The session as held writes leave it. @param {any} rt @param {any} se */
export const sessionOf = (rt, se) => rt.store.pending.session(se.id) ?? rt.s.sessions[se.id] ?? se;

/**
 * Which backend conversation the session’s agent has now: its backend, and the host it runs on, or none here. Pictures
 * that went into one aren’t in another, so a switch of backend or of host sends them again. @param {any} rt @param {any} se
 */
export function scopeOf(rt, se) {
  const persona = rt.personas.forSession(se);
  return `${persona?.backend ?? ''}@${(persona && rt.placement?.hostOf(persona)) ?? ''}`;
}

/**
 * What a session got of each review: the names of its pictures that reached its agent, at its current revision, in its
 * backend’s conversation now, and those its running turn holds, less any its transport found gone (heldNames), or a
 * read in it returned (picturesRead). What another turn held (one a stop, a failure or a restart left behind) never
 * reached its agent as far as Postbox knows. @param {any} rt @param {any} se @param {any} it
 */
export const gotOf = (rt, se, it) => hadOf(rt, se, it, { named: true });

/**
 * What a session received of a review at its current revision, the verdict’s flag (review-picture-verdict.mjs): as
 * gotOf, less what it was only named, with why it can’t come (the record’s named, a held entry’s omitted, and what a
 * read named). @param {any} rt @param {any} se @param {any} it
 */
export const receivedOf = (rt, se, it) => hadOf(rt, se, it, { named: false });

/**
 * gotOf and receivedOf: with named, what the session was only told of counts too. @param {any} rt @param {any} se @param {any} it
 * @param {{ named: boolean }} o
 */
function hadOf(rt, se, it, { named }) {
  const got = recordOf(sessionOf(rt, se), it.id);
  const revision = it.revision ?? 1;
  const running = rt.turns.get(se.id);
  const read = running?.picturesRead?.get(it.id);
  const reads = read?.revision === revision ? [...read.names, ...(named ? (read.named ?? []) : [])] : [];
  if (!got || got.revision !== revision || got.scope !== scopeOf(rt, se)) return reads.length ? new Set(reads) : null;
  const missing = missingOf(running);
  const mine = (got.held ?? []).filter((h) => h.turn === running?.id);
  const held = mine.flatMap((h) => (named ? heldNames(h, it.id, missing) : deliveredOf(h, it.id, missing)));
  return new Set([...got.names, ...(named ? (got.named ?? []).map((o) => o.name) : []), ...held, ...reads]);
}

/**
 * Keeps on the turn, in memory, what a read in it returned of a review (names) and what it only named, with why it
 * can’t come (named): a reread in the same turn gives them no more (gotOf), only names counts as received
 * (receivedOf), and nothing else counts either, as a read never settles (the header). @param {any} turn @param {any} it
 * @param {string[]} names @param {string[]} [named]
 */
export function picturesRead(turn, it, names, named = []) {
  const revision = it.revision ?? 1;
  const was = turn.picturesRead?.get(it.id);
  const same = was?.revision === revision;
  const got = [...new Set([...(same ? was.names : []), ...names])];
  const told = [...new Set([...(same ? (was.named ?? []) : []), ...named])].filter((n) => !got.includes(n));
  turn.picturesRead = new Map([...(turn.picturesRead ?? []), [it.id, { revision, names: got, named: told }]]);
}
