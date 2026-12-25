// What a session’s agent has had of a review’s pictures (#2581; review-pictures.mjs’s header is the design): the
// backend conversation they went into (scopeOf), what reached it, or its running turn holds or read (gotOf), and what a
// read in that turn returned (picturesRead). Every turn and read asks these; moved here from review-pictures.mjs.

import { earlierOf } from './review-picture-earlier.mjs';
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
export const gotOf = (rt, se, it) => hadOf(rt, se, it, { named: true, filed: true, before: false });

/**
 * What a session received of a review at its current revision as images, the verdict’s flag
 * (review-picture-verdict.mjs): as gotOf, less what it was given as files to open (filedOf) or only named, with why it
 * can’t come (the record’s named, a held entry’s omitted, and what a read named). @param {any} rt @param {any} se @param {any} it
 */
export const receivedOf = (rt, se, it) => hadOf(rt, se, it, { named: false, filed: false, before: true });

/** As receivedOf, and what it was given as files to open, which Postbox can’t see it open. @param {any} rt @param {any} se @param {any} it */
export const filedOf = (rt, se, it) => hadOf(rt, se, it, { named: false, filed: true, before: true });

/**
 * gotOf, receivedOf and filedOf: with named, what the session was only told of counts too; with filed, what it was
 * given as files to open; with before, what it had when a read asked for it again (the record’s before), which is due
 * again, so gotOf leaves it out, and still had, so the verdict’s two count it.
 * @param {any} rt @param {any} se @param {any} it @param {{ named: boolean, filed: boolean, before: boolean }} o
 */
function hadOf(rt, se, it, { named, filed, before }) {
  const got = recordOf(sessionOf(rt, se), it.id);
  const revision = it.revision ?? 1;
  const running = rt.turns.get(se.id);
  const read = running?.picturesRead?.get(it.id);
  const of = (/** @type {boolean} */ yes, /** @type {string[] | undefined} */ list) => (yes ? (list ?? []) : []);
  const reads = read?.revision === revision ? [...read.names, ...of(filed, read.filed), ...of(named, read.named)] : [];
  // Unchanged since an earlier revision, by hash (the owner’s changed-only rule): had, and received where it came as an image.
  const early = earlierOf(got, it, scopeOf(rt, se))
    .filter((e) => filed || e.as === 'names')
    .map((e) => e.name);
  if (!got || got.revision !== revision || got.scope !== scopeOf(rt, se)) return reads.length ? new Set(reads) : null;
  const missing = missingOf(running);
  const mine = (got.held ?? []).filter((h) => h.turn === running?.id && (filed || !h.filed));
  // One a turn named with the path of a copy it may open (opens) is among what it named, and a file to open.
  const held = mine.flatMap((h) => (named ? heldNames(h, it.id, missing) : [...deliveredOf(h, it.id, missing), ...of(filed, h.opens)]));
  const told = of(
    named,
    (got.named ?? []).map((o) => o.name),
  );
  const was = before ? [...(got.before?.names ?? []), ...of(filed, got.before?.filed)] : [];
  return new Set([...got.names, ...of(filed, got.filed), ...told, ...held, ...reads, ...early, ...was]);
}

/**
 * Keeps on the turn, in memory, what a read in it returned of a review: as images (names), as files to open (filed),
 * and what it only named, with why it can’t come (named). A reread in the same turn gives them no more (gotOf), the
 * verdict tells them apart (receivedOf, filedOf). The record keeps them too (readNoted), for later turns.
 * @param {any} turn @param {any} it @param {{ names?: string[], filed?: string[], named?: string[] }} got
 */
export function picturesRead(turn, it, { names = [], filed = [], named = [] }) {
  const revision = it.revision ?? 1;
  const was = turn.picturesRead?.get(it.id);
  const same = was?.revision === revision;
  const shown = [...new Set([...(same ? was.names : []), ...names])];
  const files = [...new Set([...(same ? (was.filed ?? []) : []), ...filed])].filter((n) => !shown.includes(n));
  const told = [...new Set([...(same ? (was.named ?? []) : []), ...named])].filter((n) => !shown.includes(n) && !files.includes(n));
  turn.picturesRead = new Map([...(turn.picturesRead ?? []), [it.id, { revision, names: shown, filed: files, named: told }]]);
}
