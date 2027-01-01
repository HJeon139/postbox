// The one record of a review’s pictures for a session’s agent (#2581): designs/architecture/review-pictures.md, “The
// record”. A write for one revision of a review (what a read gave, what a turn holds, an ask) goes through recordPatch,
// monotonic by revision: one of an older revision changes nothing, and one of a newer starts it over. A write that
// changes the records as they stand (settling or giving back what a turn held, forgetting, an ask that lapses) keeps
// each at its own revision. A record that holds and owes nothing is the only kind eviction takes.

import { ON_HOST } from './remote/turns-shared.mjs';
import { priorOf, withShas } from './review-picture-earlier.mjs';

/** Records a session keeps that hold and owe nothing, the newest: the open ones it’s asked to review are far fewer. */
const KEPT = 50;

/**
 * What one turn holds of a review until it reached its agent: what it carried (their hashes in shas), named with why
 * (omitted), left for room (later), found gone as it sent them (gone), and named as had at an earlier revision
 * (earlier); whether a read asked for them (asked), whether it gave them as files to open (filed), and which it named
 * with the path of a copy the turn lets its agent open (opens), files to open too. Kept on the session, so a host
 * turn’s batch outlives a restart and its reattach (picturesReattached).
 * @typedef {{ turn: string, carried: string[], omitted?: { name: string, why: string }[], later?: string[], gone?: string[], asked?: boolean, filed?: boolean, opens?: string[], shas?: Record<string, string>, earlier?: import('./review-picture-earlier.mjs').Earlier[] }} Held
 */
/**
 * What a read asked for: the names still owed, the turns started for this revision (wakes; with the inbox’s keys, each
 * turn’s key is its own, review-picture-asks.mjs), when a read last asked (at), and those whose file was gone as a turn sent them,
 * the last lost at the end (went). @typedef {{ names: string[], wakes: number, at: number, went?: string[] }} Ask
 */
/** What a turn takes of an earlier revision of a review: as review-pictures.mjs’s Taken, marked past, with those the review no longer keeps (lost). @typedef {{ itemId: string, revision: number, carried: string[], omitted: { name: string, why: string }[], asked: true, past: true, lost?: string[] }} TakenPast */
/** What a read asked for of an earlier revision, for the next turn (review-picture-past.mjs). @typedef {{ revision: number, names: string[], wakes: number, at: number }} PastAsk */
/** What a reader had, as images or as files to open, when a read asked for it again (hadBefore). @typedef {{ names?: string[], filed?: string[] }} Before */
/**
 * names: the pictures that reached the agent as images; filed: those it was given as files to open, which Postbox
 * can’t see it open; named: those it was only told of, with why none can come. Each is kept apart so none is sent or
 * asked for again at this revision, and the verdict tells them apart (review-picture-verdict.mjs). shas: the hash of
 * each in names and filed; prior: what reached the reader at earlier revisions, by hash (review-picture-earlier.mjs).
 * @typedef {{ revision: number, scope: string, names: string[], filed?: string[], named?: { name: string, why: string }[], shas?: Record<string, string>, prior?: Record<string, import('./review-picture-earlier.mjs').Prior>, before?: Before, held?: Held[], ask?: Ask, past?: PastAsk }} PictureRecord
 */

/** @param {any} se @param {string} itemId @returns {PictureRecord | null} */
export const recordOf = (se, itemId) => se?.reviewPictures?.[itemId] ?? null;

/** The revision a follow-up entry of this review is for, or null for any other entry. @param {any} e @param {string} itemId */
export const followOf = (e, itemId) => (e.retryId?.startsWith(`review-pictures ${itemId} `) ? Number(e.retryId.split(' ')[2]) : null);

/**
 * The revision of a review a follow-up is owed for: its record’s, while its ask still owes names; none otherwise. A
 * follow-up entry of any other revision is spent, whatever left it so: an edit, a turn that delivered the names, an
 * ask that lapsed or went with its review, or a record evicted. @param {any} se @param {string} itemId
 */
export const owingRevision = (se, itemId) => (openAsk(se, itemId) ? recordOf(se, itemId)?.revision : undefined);

/**
 * Stops each waiting follow-up entry (of one review, or of every review) that no open ask owes (followUpOwed). The one
 * rule for an edit, a settled turn and a lapse (review-picture-asks.mjs), and for Delivery’s wake, so one that waits
 * again after a Retry, a lost turn or a restart is stopped before any turn starts; none is taken meanwhile (heldBack).
 * @param {any} delivery @param {string} sessionId @param {string} [itemId]
 */
export function supersededDropped(delivery, sessionId, itemId) {
  for (const e of delivery.waiting(sessionId))
    if ((itemId === undefined || followItem(e) === itemId) && !followUpOwed(delivery.store, e)) delivery.patch(e, { state: 'stopped' });
}

/** The review a follow-up entry is for, or null for any other entry. @param {any} e */
const followItem = (e) => (e.retryId?.startsWith('review-pictures ') ? e.retryId.split(' ')[1] : null);

/**
 * Whether an entry may start a turn as far as a review’s pictures go: any but a follow-up no open ask owes now
 * (owingRevision), read from its session as held writes leave it, and only for a follow-up. Delivery holds back one
 * that isn’t (entry-held.mjs), so none is taken between its going stale and the next wake. @param {any} store @param {any} e
 */
export function followUpOwed(store, e) {
  const id = followItem(e);
  return id === null || followOf(e, id) === owingRevision(store.pending.session(e.sessionId), id);
}

/** The session’s ask of a review that still owes some names, or null. @param {any} se @param {string} itemId @returns {Ask | null} */
export function openAsk(se, itemId) {
  const a = recordOf(se, itemId)?.ask;
  return a?.names?.length ? a : null;
}

/** Whether a batch’s note of a missing picture is of an earlier revision it took (a Taken marked past), not of its review’s current one. @param {any} batch @param {any} m */
const ofPast = (batch, m) => (batch.taken ?? []).some((/** @type {any} */ t) => t.past && t.itemId === m.itemId && t.revision === m.revision);

/**
 * The pictures a turn’s adapter found gone as it sent them (turn-pictures.mjs, missed), `${itemId}\n${name}`: those of
 * each review’s current revision, or with past those of an earlier revision it took. @param {any} turn @param {{ past?: boolean }} [o]
 */
export const missingOf = (turn, { past = false } = {}) =>
  new Set(
    (turn?.picturesOut ?? []).flatMap((/** @type {any} */ p) =>
      (p.missing ?? []).filter((/** @type {any} */ m) => ofPast(p, m) === past).map((/** @type {any} */ m) => `${m.itemId}\n${m.name}`),
    ),
  );

/**
 * What a held entry delivered: what it carried, less what its transport found gone, as recorded (gone) or as its
 * adapter noted it (missing). Settlement and a reread in the same turn both ask this. @param {Held} h @param {string} itemId @param {Set<string>} missing
 */
export const deliveredOf = (h, itemId, missing) => h.carried.filter((n) => !h.gone?.includes(n) && !missing.has(`${itemId}\n${n}`));

/** What a held entry counts as had while its turn runs: what it delivered, and what it named with why. @param {Held} h @param {string} itemId @param {Set<string>} missing */
export const heldNames = (h, itemId, missing) => [...deliveredOf(h, itemId, missing), ...(h.omitted ?? []).map((o) => o.name)];

/**
 * A read gave its reader these pictures (review-picture-reads.mjs): as images (names), by path (filed), or named with
 * why they can’t come (named). They’re its from now on at this revision, so a reread in a later turn gives none of
 * them, as one in the same turn doesn’t (designs/architecture/review-pictures.md, “Reads”): an agent that lost one names it in read_message’s pictures.
 * @param {any} rt @param {string} sessionId @param {any} it @param {string} scope
 * @param {{ names?: string[], filed?: string[], named?: { name: string, why: string }[], shas?: { name: string, sha256?: string }[] }} got
 *   shas: the pictures it gave, for their hashes
 */
export function readNoted(rt, sessionId, it, scope, { names = [], filed = [], named = [], shas = [] }) {
  if (!names.length && !filed.length && !named.length) return;
  rt.sessions.update(
    sessionId,
    (/** @type {any} */ now) =>
      recordPatch(now, it.id, it.revision ?? 1, scope, (r) => {
        const shown = [...new Set([...r.names, ...names])];
        const files = [...new Set([...(r.filed ?? []), ...filed])].filter((n) => !shown.includes(n));
        const told = [...(r.named ?? []), ...named].filter(
          (o, i, all) => !shown.includes(o.name) && !files.includes(o.name) && all.findIndex((x) => x.name === o.name) === i,
        );
        return { ...r, names: shown, ...(files.length ? { filed: files } : {}), ...(told.length ? { named: told } : {}), ...withShas(r, shas) };
      }) ?? {},
  );
}

/**
 * What a record keeps of these pictures as a read asks for them again (review-picture-asks.mjs, askedRecord): those its
 * reader had, as images (names) or as files to open (filed), from what reached it and what the turn that asks carried,
 * with what it kept so before. They’re due again, and still had: a verdict given meanwhile says so
 * (review-picture-verdict.mjs). Only a picture a turn can carry is asked for, so none is one a turn named with a file. @param {PictureRecord} r @param {string[]} asked
 * @param {{ itemId?: string, turn?: any }} [o]  the review, and the turn the read runs in
 * @returns {{ before?: Before }}
 */
export function hadBefore(r, asked, { itemId = '', turn } = {}) {
  const mine = (r.held ?? []).filter((h) => turn?.id && h.turn === turn.id);
  const missing = missingOf(turn);
  const carried = (/** @type {boolean} */ filed) => mine.filter((h) => Boolean(h.filed) === filed).flatMap((h) => deliveredOf(h, itemId, missing));
  const again = (/** @type {string[]} */ list) => list.filter((n) => asked.includes(n));
  const names = [...new Set([...(r.before?.names ?? []), ...again([...r.names, ...carried(false)])])];
  const filed = [...new Set([...(r.before?.filed ?? []), ...again([...(r.filed ?? []), ...carried(true)])])].filter((n) => !names.includes(n));
  if (!names.length && !filed.length) return {};
  return { before: { ...(names.length ? { names } : {}), ...(filed.length ? { filed } : {}) } };
}

/** Whether a record holds anything of a turn, or owes anything, an earlier revision’s pictures included. @param {PictureRecord | null | undefined} r */
const busy = (r) => Boolean(r?.held?.length || r?.ask?.names?.length || r?.past?.names?.length);

/**
 * The records without the asks for an earlier revision of reviews that are gone (review-picture-past.mjs, askPast):
 * no turn can settle those, and a record that owes one is never evicted. @param {Record<string, PictureRecord>} records
 * @param {(itemId: string) => boolean} gone
 */
export function withoutGonePast(records, gone) {
  return Object.fromEntries(
    Object.entries(records).map(([id, r]) => {
      if (!r?.past || !gone(id)) return [id, r];
      const { past: _, ...rest } = r;
      return [id, rest];
    }),
  );
}

/**
 * The session’s records with this review’s changed by fn, monotonic by revision: null (no change) for an older revision
 * than the record’s; a newer one, or another scope, starts it over, keeping only what it owes for the same revision
 * in another scope. The record changed goes last, and only records that hold and owe nothing past the newest KEPT go.
 * @param {any} now  the session, as Sessions.update gives it @param {string} itemId @param {number} revision @param {string} scope
 * @param {(r: PictureRecord) => PictureRecord} fn @returns {{ reviewPictures: Record<string, PictureRecord> } | null}
 */
export function recordPatch(now, itemId, revision, scope, fn) {
  const was = recordOf(now, itemId);
  if (was && was.revision > revision) return null;
  const same = was?.revision === revision;
  // A newer revision in the same scope keeps what reached the reader before, by hash, so an unchanged picture isn’t sent again.
  const prior = !same && was ? priorOf(was, revision, scope) : {};
  /** @type {PictureRecord} */
  const base =
    same && was.scope === scope
      ? was
      : { revision, scope, names: [], ...(same && was.ask ? { ask: was.ask } : {}), ...(Object.keys(prior).length ? { prior } : {}), ...pastOf(was) };
  const { [itemId]: _, ...rest } = now.reviewPictures ?? {};
  return { reviewPictures: kept({ ...rest, [itemId]: fn(base) }) };
}

/**
 * The records with at most `most` asks for an earlier revision (review-picture-past.mjs, askPast): past them the oldest
 * lapse, by when each was asked, never the one just asked (keep), and are given back so the reader is told. They’d
 * otherwise never go, as a record that owes one isn’t evicted. @param {Record<string, PictureRecord>} records
 * @param {number} most @param {string} keep
 * @returns {{ records: Record<string, PictureRecord>, lapsed: { id: string, past: PastAsk }[] }}
 */
export function withinPastAsks(records, most, keep) {
  const asking = Object.keys(records).filter((id) => records[id]?.past?.names.length);
  const oldest = asking.filter((id) => id !== keep).sort((a, b) => (records[a].past?.at ?? 0) - (records[b].past?.at ?? 0));
  const drop = oldest.slice(0, Math.max(0, asking.length - most));
  const lapsed = drop.map((id) => ({ id, past: /** @type {PastAsk} */ (records[id].past) }));
  return { records: withoutGonePast(records, (id) => drop.includes(id)), lapsed };
}

/** A record’s ask for an earlier revision’s pictures, which a record started over keeps: that revision is as it was. @param {PictureRecord | null} r */
const pastOf = (r) => (r?.past ? { past: r.past } : {});

/** Records past the newest KEPT that hold and owe nothing go, the oldest first. @param {Record<string, PictureRecord>} records */
export function kept(records) {
  const idle = Object.keys(records).filter((id) => !busy(records[id]));
  const drop = new Set(idle.slice(0, Math.max(0, idle.length - KEPT)));
  return Object.fromEntries(Object.entries(records).filter(([id]) => !drop.has(id)));
}

/**
 * Whether a turn’s host turn may still be attached: the session’s remote turn is this one’s and still on its host as
 * far as Postbox knows (ON_HOST, as the restore and the reattach read it). What such a turn carried isn’t settled when
 * it ends here: the attached turn settles it (picturesReattached), or its abandoning releases it (picturesAbandoned).
 * @param {any} se @param {string | undefined} turnId
 */
export const attachable = (se, turnId) => Boolean(turnId && ON_HOST.has(se?.remoteTurn?.state) && se.remoteTurn.rtTurn === turnId);

/** Whether a session’s records hold anything of this turn, or of any turn. @param {any} se @param {string} [turn] */
export const holds = (se, turn) =>
  Object.values(se?.reviewPictures ?? {}).some((r) => /** @type {any} */ (r)?.held?.some((/** @type {Held} */ h) => turn === undefined || h.turn === turn));

/**
 * A host turn’s files are ready to go (rt.remote.prepare): what its transport found gone (missing) is written on the
 * turn’s held entries (gone), so a restart and reattach settle the batch as it went. @param {any} rt @param {string} sessionId @param {any} turn
 */
export function picturesSent(rt, sessionId, turn) {
  const missing = missingOf(turn);
  if (!missing.size) return;
  rt.sessions.update(sessionId, (/** @type {any} */ now) => ({
    reviewPictures: mapHeld(now.reviewPictures, (h, id) =>
      h.turn !== turn.id ? h : { ...h, gone: [...new Set([...(h.gone ?? []), ...h.carried.filter((n) => missing.has(`${id}\n${n}`))])] },
    ),
  }));
}

/**
 * The records with each held entry changed by fn: kept as it gives it, or dropped for null. With drop, a record left
 * holding, having and owing nothing goes. @param {Record<string, PictureRecord>} records
 * @param {(h: Held, id: string) => Held | null} fn @param {{ drop?: boolean }} [o]
 */
export function mapHeld(records = {}, fn, { drop = false } = {}) {
  /** @type {Record<string, PictureRecord>} */
  const out = {};
  for (const [id, r] of Object.entries(records)) {
    if (!r?.held?.length) {
      out[id] = r;
      continue;
    }
    const { held: _, ...rest } = r;
    const held = /** @type {Held[]} */ (r.held.map((h) => fn(h, id)).filter(Boolean));
    if (drop && !held.length && !rest.names.length && !rest.filed?.length && !rest.named?.length && !rest.before && !rest.ask && !rest.past) continue;
    out[id] = { ...rest, ...(held.length ? { held } : {}) };
  }
  return kept(out);
}

/**
 * A host turn attached again after a restart (turns-start.mjs, attachTo) goes on as a new turn here: what the old one
 * held is the new one’s, which settles it when it ends. @param {any} rt @param {string} sessionId @param {string | undefined} from @param {string} to
 */
export function picturesReattached(rt, sessionId, from, to) {
  if (!from || from === to || !holds(rt.store.pending.session(sessionId), from)) return;
  rt.sessions.update(sessionId, (/** @type {any} */ now) => ({
    reviewPictures: mapHeld(now.reviewPictures, (h) => (h.turn === from ? { ...h, turn: to } : h)),
  }));
}

/**
 * Gives back what a turn that never reached its agent held (store-outage.mjs, takenBack, #1171): each review it carried
 * pictures of is due again, so its Retry, or the next turn, carries them; what reached the agent before stays, and so
 * does any ask, which the Retry answers. @param {any} rt @param {string} sessionId @param {any} turn
 */
export function picturesBack(rt, sessionId, turn) {
  if (!turn?.id || !holds(rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId], turn.id)) return;
  rt.sessions.update(sessionId, (/** @type {any} */ now) => ({
    reviewPictures: mapHeld(now.reviewPictures, (h) => (h.turn === turn.id ? null : h), { drop: true }),
  }));
}

/** Where each backend keeps the id of its own conversation, in what its adapter saves (ctx.saveState). */
const CONVERSATION_IDS = ['claudeSessionId', 'codexThreadId', 'kiroSessionId', 'agySessionId'];

/**
 * Whether a save starts the backend’s conversation over: an id it had cleared or replaced, as a resume that failed, a
 * session too large to go on, or a fork point gone does (claude-code.mjs, kiro-cli.mjs, antigravity-cli.mjs). The first
 * id a conversation gets doesn’t: what the turn carried went into that conversation. A switch to another backend or
 * host is scopeOf’s (review-picture-had.mjs).
 * @param {Record<string, any>} before  what the adapter had saved @param {Record<string, any>} patch
 */
export const startsOver = (before, patch) => CONVERSATION_IDS.some((k) => Object.hasOwn(patch, k) && before[k] && patch[k] !== before[k]);

/**
 * Forgets which pictures a session’s agent got (#2581) once its backend starts its conversation over, since the new one
 * holds none of them, so each review it owes sends them again. What the turn that starts it over carries stays held,
 * and only that: its fresh attempt sends that turn’s message, and those pictures, into the new conversation, and none
 * that reached the old one before. @param {any} rt @param {string} sessionId @param {any} turn  the running turn, or undefined
 */
export function picturesForgotten(rt, sessionId, turn) {
  rt.sessions.update(sessionId, (/** @type {any} */ now) => {
    /** @type {Record<string, PictureRecord>} */
    const out = {};
    for (const [id, r] of Object.entries(/** @type {Record<string, PictureRecord>} */ (now.reviewPictures ?? {}))) {
      const held = (r?.held ?? []).filter((h) => turn && h.turn === turn.id);
      if (held.length || r?.ask || r?.past)
        out[id] = { revision: r.revision, scope: r.scope, names: [], ...(held.length ? { held } : {}), ...(r.ask ? { ask: r.ask } : {}), ...pastOf(r) };
    }
    return { reviewPictures: out };
  });
}

/**
 * The turn reached its agent: what it carried of an earlier revision, named with why, or said lost is no longer asked
 * for; what it left for room still is, for the next turn. One that never reached its agent keeps its asks whole, and
 * so does a host turn that may still be attached (review-picture-past.mjs fits them, picturesSettled calls this).
 * @param {any} rt @param {string} sessionId @param {any} turn @param {any} se  the session as held writes leave it
 */
export function pastSettled(rt, sessionId, turn, se) {
  /** @type {TakenPast[]} */
  const taken = turn?.picturesPast ?? [];
  if (!taken.length || (turn.remote && attachable(se, turn.id))) return;
  const missing = missingOf(turn, { past: true });
  rt.sessions.update(sessionId, (/** @type {any} */ now) => {
    const records = { .../** @type {Record<string, PictureRecord>} */ (now.reviewPictures ?? {}) };
    for (const t of taken) {
      const { past, ...rest } = records[t.itemId] ?? {};
      if (!past || past.revision !== t.revision) continue;
      const done = new Set([...t.carried.filter((n) => !missing.has(`${t.itemId}\n${n}`)), ...t.omitted.map((o) => o.name), ...(t.lost ?? [])]);
      const names = past.names.filter((n) => !done.has(n));
      records[t.itemId] = /** @type {PictureRecord} */ (names.length ? { ...rest, past: { ...past, names } } : rest);
    }
    return { reviewPictures: records };
  });
}
