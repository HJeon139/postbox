// What a read_message asks for of a review’s pictures, and the turn that ask starts (#2581; designs/architecture/
// review-pictures.md, “Reads” and “The record”). A hosted read whose agent can’t take the pictures in its answer asks for them (the record’s ask,
// review-picture-record.mjs), and the agent’s next turn carries them (dueOf). Only waiting work of the same revision is
// the same work: a follow-up entry taken, delivered or stopped is done with, so a later reread gets a turn of its own,
// under a key of its own, numbered past every key of that revision the inbox still holds (keyAfter).

import {
  attachable,
  deliveredOf,
  followOf,
  hadBefore,
  holds,
  kept,
  mapHeld,
  missingOf,
  openAsk,
  pastSettled,
  recordOf,
  recordPatch,
  supersededDropped,
} from './review-picture-record.mjs';
import { reviewAt } from './review-required.mjs';

/** @typedef {import('./review-picture-record.mjs').PictureRecord} PictureRecord */
/** @typedef {import('./review-picture-record.mjs').Held} Held */

/** The session as held writes leave it, by its id. @param {any} rt @param {string} id */
const sessionNow = (rt, id) => rt.store.pending.session(id) ?? rt.s.sessions[id];

/**
 * The turns Postbox starts for what reads asked for (followUp): at most perRevision for one revision of a review, and
 * perHour for a session’s reads in all (pictureWakes, kept apart from the records, so none going lets more start), so
 * rereads, or a batch that takes several turns, can’t start turn after turn. Past them, an ask still stands, and the
 * agent’s next turn, whatever starts it, carries what it asked for.
 */
export const FOLLOW_UPS = { perRevision: 3, perHour: 12 };
const HOUR = 60 * 60 * 1000;

/** The key of the turns started for a review’s asks of one revision, before their count. @param {string} itemId @param {number} revision */
export const followKey = (itemId, revision) => `review-pictures ${itemId} ${revision} `;

/**
 * The next turn’s key under a prefix (followKey’s, for a revision’s ask), and how many it started: past the count
 * given and every key of that prefix the inbox still holds, so a record evicted or started over never takes a key
 * Delivery would answer with an entry it has (delivery.mjs, send). @param {any} rt @param {string} sessionId @param {string} prefix @param {number} wakes
 */
export function keyAfter(rt, sessionId, prefix, wakes) {
  let started = wakes;
  for (const e of rt.delivery.inbox(sessionId)) if (e.retryId?.startsWith(prefix)) started = Math.max(started, Number(e.retryId.slice(prefix.length)) || 0);
  return { started, retryId: `${prefix}${started + 1}` };
}

/**
 * The most open asks a session keeps (lapseAsks): a reader that reads faster than its turns carry the pictures keeps
 * every ask a follow-up waits for or a turn took, then the newest of the rest, and is told of the others, which a
 * reread asks for again. Asks with a follow-up count toward it, but never lapse, at a restart either: they are work
 * Postbox queued, and FOLLOW_UPS bounds how many start. So a session saved with more of them than this keeps them all.
 */
export const ASKS = 20;

/**
 * Lets a session’s open asks past ASKS lapse, only of those no follow-up entry waits for and no turn took: the oldest
 * first, by when each was asked and then, for asks of the same millisecond, by when its record was last written
 * (recordPatch moves it to the end). Tells the reader which, with the read that asks again. A notice, which starts no
 * turn. @param {any} rt @param {string} sessionId
 */
export function lapseAsks(rt, sessionId) {
  const se = sessionNow(rt, sessionId);
  const open = Object.keys(se?.reviewPictures ?? {}).filter((id) => openAsk(se, id));
  if (open.length <= ASKS) return;
  const inbox = rt.delivery.inbox(sessionId);
  const pending = new Set(
    open.filter((id) => inbox.some((/** @type {any} */ e) => (e.state === 'waiting' || e.state === 'taken') && followOf(e, id) === recordOf(se, id)?.revision)),
  );
  const at = (/** @type {string} */ id) => openAsk(se, id)?.at ?? 0;
  const written = new Map(open.map((id, i) => [id, i]));
  const lapsed = open
    .filter((id) => !pending.has(id))
    .sort((a, b) => at(b) - at(a) || /** @type {number} */ (written.get(b)) - /** @type {number} */ (written.get(a)))
    .slice(Math.max(0, ASKS - pending.size));
  if (!lapsed.length) return;
  rt.sessions.update(sessionId, (/** @type {any} */ now) => ({
    reviewPictures: kept(Object.fromEntries(Object.entries(now.reviewPictures ?? {}).map(([id, r]) => [id, lapsed.includes(id) ? withoutAsk(r) : r]))),
  }));
  for (const id of lapsed) supersededDropped(rt.delivery, sessionId, id);
  if (!se.threadId) return;
  const text = `[Postbox] Postbox let your oldest asks for review pictures lapse, as more than ${ASKS} waited. Each of these asks for its review’s pictures again: ${lapsed.map((id) => `read_message { id: "${id}" }`).join(', ')}.`;
  rt.delivery.send({ sessionId, threadId: se.threadId, source: 'notice', text }, { wake: false });
}

/** A record without its ask. @param {any} r */
const withoutAsk = (r) => {
  const { ask: _, ...rest } = r;
  return rest;
};

/**
 * Asks again, at a review’s new revision, for its pictures, for a turn whose batch had them asked for at a revision the
 * review moved on from while it was fitted (review-pictures.mjs, handedOff). @param {any} rt @param {string} sessionId
 * @param {any} it  the review as it is now @param {string[]} names @param {string} scope
 */
export function askAgain(rt, sessionId, it, names, scope) {
  if (!names.length) return;
  rt.sessions.update(sessionId, (/** @type {any} */ now) => recordPatch(now, it.id, it.revision ?? 1, scope, (r) => askedRecord(r, names)) ?? {});
  lapseAsks(rt, sessionId);
}

/**
 * Tells the agent which pictures it asked for didn’t come, as their files went while its turn sent them: no turn
 * starts for them, and its next turn carries them. A notice, which starts no turn.
 * @param {any} rt @param {string} sessionId @param {{ itemId: string, revision: number, names: string[] }} o
 */
export function tellWaiting(rt, sessionId, { itemId, revision, names }) {
  const se = sessionNow(rt, sessionId);
  if (!se?.threadId) return;
  const text = `[Postbox] These pictures of revision ${revision} of review ${itemId}, which your read_message asked for, didn’t come with your turn, as a file went while it was sent: ${names.join(', ')}. Your next turn’s message carries them if the review still shows them.`;
  rt.delivery.send({ sessionId, threadId: se.threadId, source: 'notice', text }, { wake: false });
}

/**
 * Where a turn started for an ask stands: one already waits for the agent (waiting), one was queued now (started),
 * none was, past FOLLOW_UPS (capped, with why), or none could be (none); held says why a waiting one can’t start yet.
 * @typedef {{ state: 'waiting' | 'started', held: string | null } | { state: 'capped', why: string } | { state: 'none' }} FollowUp
 */

/**
 * Queues the agent’s next turn for the pictures a read asked for, which that turn carries (dueOf), unless one already
 * waits; within FOLLOW_UPS. It counts as queued only when Delivery holds it waiting under its own key. Settlement
 * queues one without waking (wake: false), so the end of its turn decides whether it starts, once that turn’s quota or
 * failure is recorded. @param {any} rt @param {string} sessionId @param {string} itemId @param {{ wake?: boolean }} [o]
 * @returns {FollowUp}
 */
export function followUp(rt, sessionId, itemId, { wake = true } = {}) {
  const se = sessionNow(rt, sessionId);
  const ask = openAsk(se, itemId);
  const revision = recordOf(se, itemId)?.revision;
  if (!se || !ask || revision === undefined) return { state: 'none' };
  const held = heldWhy(rt, sessionId);
  if (rt.delivery.waiting(sessionId).some((/** @type {any} */ e) => followOf(e, itemId) === revision)) return { state: 'waiting', held };
  const now = Date.now();
  const lately = (se.pictureWakes ?? []).filter((/** @type {number} */ t) => now - t < HOUR);
  const { started, retryId } = keyAfter(rt, sessionId, followKey(itemId, revision), ask.wakes);
  if (started >= FOLLOW_UPS.perRevision) return { state: 'capped', why: `it started ${started} for revision ${revision} of this review already` };
  if (lately.length >= FOLLOW_UPS.perHour) return { state: 'capped', why: `it started ${lately.length} for your reads in the last hour` };
  // Which came, of which revision, the message says from what its turn carries (turn-pictures.mjs, picturesNote), in
  // place of this text, which shows only when it carries nothing of the review (askedFor).
  const text = `Postbox started this turn for the pictures of review ${itemId} that your read_message asked for, and none of them came with it: another turn gave them, or the review changed. read_message { id: "${itemId}" } reads it as it is now.`;
  // An entry that starts a turn (a notice never does), one for each turn started: its count makes its key its own.
  const entry = rt.delivery.send(
    { sessionId, threadId: se.threadId, source: 'check', text: 'The pictures you asked for', message: { kind: 'notice', text, askedFor: itemId }, retryId },
    { wake },
  );
  if (entry?.state !== 'waiting' || entry.retryId !== retryId) return { state: 'none' };
  // Counted once Delivery holds it waiting, so a turn that never queued spends neither count.
  rt.sessions.update(sessionId, (/** @type {any} */ s) => ({
    ...recordPatch(s, itemId, revision, recordOf(s, itemId)?.scope ?? '', (r) => (r.ask ? { ...r, ask: { ...r.ask, wakes: started + 1 } } : r)),
    pictureWakes: [...(s.pictureWakes ?? []).filter((/** @type {number} */ t) => now - t < HOUR), now].slice(-FOLLOW_UPS.perHour),
  }));
  return { state: 'started', held };
}

/**
 * A review moved to a newer revision (block-written.mjs, asked): each reader’s ask of an older one is retired with the
 * turn it waits for, as its record starts over, and the reader is told, so no turn says it carries pictures the review
 * no longer shows. @param {any} rt @param {string} itemId @param {number} revision
 */
export function picturesRevised(rt, itemId, revision) {
  for (const id of rt.delivery.sessionIds()) {
    const was = recordOf(sessionNow(rt, id), itemId);
    if (!was || was.revision >= revision) continue;
    rt.sessions.update(id, (/** @type {any} */ now) => recordPatch(now, itemId, revision, was.scope, (r) => r) ?? {});
    supersededDropped(rt.delivery, id, itemId);
    const se = sessionNow(rt, id);
    if (!was.ask?.names?.length || !se?.threadId) continue;
    const text = `[Postbox] Review ${itemId} changed to revision ${revision}, so the pictures of revision ${was.revision} your read_message asked for won’t come: ${was.ask.names.join(', ')}. read_message { id: "${itemId}" } reads the new revision with its pictures.`;
    rt.delivery.send({ sessionId: id, threadId: se.threadId, source: 'notice', text }, { wake: false });
  }
}

/**
 * A host turn Postbox gave up attaching (remote/turns-resume.mjs, interrupted): what it held never surely reached its
 * agent, so it goes, as a turn that never reached its agent gives it back, and each ask still owed queues its turn
 * again, without waking (followUp): the person’s resume, or the agent’s next turn, carries them.
 * @param {any} rt @param {string} sessionId @param {string | undefined} turnId
 */
export function picturesAbandoned(rt, sessionId, turnId) {
  const se = sessionNow(rt, sessionId);
  if (!turnId || !holds(se, turnId)) return;
  const ids = Object.keys(se.reviewPictures ?? {}).filter((id) => se.reviewPictures[id]?.held?.some((/** @type {Held} */ h) => h.turn === turnId));
  rt.sessions.update(sessionId, (/** @type {any} */ now) => ({
    reviewPictures: mapHeld(now.reviewPictures, (h) => (h.turn === turnId ? null : h), { drop: true }),
  }));
  for (const id of ids) followUp(rt, sessionId, id, { wake: false });
}

/**
 * Why a turn for an ask can’t start yet, or null: its run clock (paused, expired or ended, run-clock-install.mjs). A
 * read runs in its agent’s turn, and how that turn ends decides the rest (out of quota, a failure that waits for the
 * person), which hold the entry then, as they hold any check (entry-starts.mjs). @param {any} rt @param {string} sessionId
 */
const heldWhy = (rt, sessionId) => (rt.delivery.clockHeld?.(sessionId) ? 'its run clock holds it' : null);

/**
 * Whether the read’s turn still runs: one the person stopped, or that ended, while the read checked its pictures asks
 * for nothing and starts nothing. A read outside a turn has none to check. @param {any} rt @param {any} se @param {any} turn
 */
export function turnLives(rt, se, turn) {
  if (!turn?.id) return true;
  const now = rt.turns.get(se.id);
  return !turn.closed && now?.id === turn.id && !now.closed;
}

/**
 * Asks for these pictures for the agent’s next turn, and says where that stands: its record no longer counts them as
 * given, and an entry starts that turn (followUp), unless one waits or FOLLOW_UPS is reached. Checked after the read’s
 * waits: a stopped turn, a store that can’t be written, or a review that moved on asks for nothing.
 * @param {any} rt @param {any} se @param {any} turn @param {any} it
 * @param {string[]} names @param {{ saves: boolean }} asked  set once the ask is written @param {{ scope: string, moved: () => string }} o
 */
export function askPictures(rt, se, turn, it, names, asked, { scope, moved }) {
  const list = names.join(', ');
  const again = `read_message { id: "${it.id}" }`;
  if (!turnLives(rt, se, turn))
    return `This turn was stopped, so Postbox asked for none of these, and starts no turn for them: ${list}. ${again} in a later turn returns them, or asks for them again.`;
  // Why the store can’t be written stays in Postbox’s own log (store-retry.mjs): it can name this computer’s paths.
  if (!rt.store.writable)
    return `Postbox can’t save an ask for these just now, as it can’t write its store, so none come by themselves: ${list}. ${again} once it can asks for them again.`;
  const revision = it.revision ?? 1;
  let wrote = !moved();
  if (wrote)
    rt.sessions.update(se.id, (/** @type {any} */ now) => {
      const patch = recordPatch(now, it.id, revision, scope, (r) => askedRecord(r, names, { itemId: it.id, turn }));
      wrote = patch !== null;
      return patch ?? {};
    });
  if (!wrote)
    return moved() || `[Postbox] Postbox has a newer revision of this review than this read, so it asked for none of these: ${list}. ${again} again reads it.`;
  asked.saves = true;
  const f = followUp(rt, se.id, it.id);
  lapseAsks(rt, se.id);
  if (f.state === 'capped') return `Postbox starts no turn for these, as ${f.why}; your next turn’s message carries them, whatever starts it: ${list}.`;
  if (f.state === 'none') return `Postbox couldn’t queue a turn for these just now; your next turn’s message carries them, whatever starts it: ${list}.`;
  if (f.held) return `Postbox asked for these for your next turn, which can’t start yet (${f.held}); its message carries them once it does: ${list}.`;
  if (f.state === 'waiting') return `Postbox already asked for these: they come with your next turn’s message, which starts once this turn ends: ${list}.`;
  return `Postbox sends these with your next turn’s message, which starts once this turn ends: ${list}.`;
}

/**
 * The record once these pictures are asked for: it no longer counts them as given, nor does what a turn holds, so each
 * is due again, and its ask owes them, with what it owed still, and keeps its count. What its reader had of them, it
 * still had (hadBefore), kept apart. @param {import('./review-picture-record.mjs').PictureRecord} r @param {string[]} names
 * @param {{ itemId?: string, turn?: any }} [o]  the review, and the turn the read that asks runs in
 */
function askedRecord(r, names, o) {
  const out = (/** @type {string[]} */ list) => list.filter((n) => !names.includes(n));
  const named = (r.named ?? []).filter((o) => !names.includes(o.name));
  const filed = out(r.filed ?? []);
  const { named: _, filed: _f, ...rest } = r;
  return {
    ...rest,
    names: out(r.names),
    ...(filed.length ? { filed } : {}),
    ...(named.length ? { named } : {}),
    ...hadBefore(r, names, o),
    ...(r.held ? { held: r.held.map((h) => heldWithout(h, names)) } : {}),
    ask: { names: [...new Set([...(r.ask?.names ?? []), ...names])], wakes: r.ask?.wakes ?? 0, at: Date.now() },
  };
}

/**
 * A held entry without these pictures, which a read asked for again: neither carried, named, nor named as unchanged
 * since an earlier revision, so its turn’s end settles none of them as had. @param {Held} h @param {string[]} names @returns {Held}
 */
const heldWithout = (h, names) => ({
  ...h,
  carried: h.carried.filter((n) => !names.includes(n)),
  ...(h.omitted ? { omitted: h.omitted.filter((o) => !names.includes(o.name)) } : {}),
  ...(h.earlier ? { earlier: h.earlier.filter((e) => !names.includes(e.name)) } : {}),
});

/**
 * What a turn’s held entries settle as files to open: what a batch of files delivered, what it named with the path of a
 * copy its turn held (opens), and what it named as unchanged since it came as a file at an earlier revision.
 * @param {Held[]} mine @param {string} id @param {Set<string>} missing
 */
const filedBy = (mine, id, missing) => [
  ...mine.filter((h) => h.filed).flatMap((h) => deliveredOf(h, id, missing)),
  ...mine.flatMap((h) => h.opens ?? []),
  ...mine.flatMap((h) => (h.earlier ?? []).filter((e) => e.as === 'filed').map((e) => e.name)),
];

/**
 * The turn reached its agent (turn-finish.mjs, turn-stop.mjs): what it delivered of each review, named with why, or
 * named as had at an earlier revision is the agent’s, and an ask loses those names. A host turn that may still be
 * attached settles nothing yet (attachable). One still owing names starts the next turn, unwoken, when this one
 * delivered some or was short of room, and none after a Stop; one whose names went as they were sent says so; a
 * waiting turn no ask owes is stopped (supersededDropped). @param {any} rt @param {string} sessionId
 * @param {any} turn @param {{ stopped?: boolean }} [o]
 */
export function picturesSettled(rt, sessionId, turn, { stopped = false } = {}) {
  const se = sessionNow(rt, sessionId);
  // What it carried of an earlier revision settles apart from the records, whatever they hold.
  pastSettled(rt, sessionId, turn, se);
  if (!turn?.id || !holds(se, turn.id) || (turn.remote && attachable(se, turn.id))) return;
  const missing = missingOf(turn);
  /** @type {{ itemId: string, revision: number, next: boolean, gone: string[] }[]} */
  const after = [];
  rt.sessions.update(sessionId, (/** @type {any} */ now) => {
    /** @type {Record<string, PictureRecord>} */
    const out = {};
    for (const [id, r] of Object.entries(/** @type {Record<string, PictureRecord>} */ (now.reviewPictures ?? {}))) {
      const mine = (r?.held ?? []).filter((h) => h.turn === turn.id);
      // Another turn’s entry stays only while its host turn may be attached: any other can’t reach its agent now.
      const held = (r?.held ?? []).filter((h) => h.turn !== turn.id && attachable(now, h.turn));
      if (!mine.length && held.length === (r?.held?.length ?? 0)) {
        out[id] = r;
        continue;
      }
      const delivered = mine.flatMap((h) => deliveredOf(h, id, missing));
      // What reached it as images, what it was given as files to open, and what it was only named, with why, are kept
      // apart: none comes again, and the verdict tells them apart (review-picture-verdict.mjs).
      // One unchanged since an earlier revision, named as given then, settles as it reached the reader then.
      const early = mine.flatMap((h) => h.earlier ?? []);
      const shown = early.filter((e) => e.as === 'names').map((e) => e.name);
      const names = [...new Set([...r.names, ...mine.filter((h) => !h.filed).flatMap((h) => deliveredOf(h, id, missing)), ...shown])];
      const filed = [...new Set([...(r.filed ?? []), ...filedBy(mine, id, missing)])].filter((n) => !names.includes(n));
      const shas = { ...r.shas, ...Object.assign({}, ...mine.map((h) => h.shas ?? {})), ...Object.fromEntries(early.map((e) => [e.name, e.sha256])) };
      const named = [...(r.named ?? []), ...mine.flatMap((h) => h.omitted ?? [])].filter(
        (o, i, all) => !names.includes(o.name) && !filed.includes(o.name) && all.findIndex((x) => x.name === o.name) === i,
      );
      const gave = new Set([...names, ...filed, ...named.map((o) => o.name)]);
      const owed = (r.ask?.names ?? []).filter((n) => !gave.has(n));
      const { held: _, ask, named: _n, filed: _f, ...rest } = r;
      out[id] = {
        ...rest,
        names,
        ...(filed.length ? { filed } : {}),
        ...(named.length ? { named } : {}),
        ...(Object.keys(shas).length ? { shas } : {}),
        ...(held.length ? { held } : {}),
        ...(ask ? { ask: { ...ask, names: owed } } : {}),
      };
      if (!mine.some((h) => h.asked)) continue;
      const gone = owed.filter((n) => mine.some((h) => h.carried.includes(n) && !delivered.includes(n)));
      const room = owed.some((n) => mine.some((h) => h.later?.includes(n)));
      after.push({ itemId: id, revision: r.revision, next: owed.length > 0 && (delivered.length > 0 || room), gone });
    }
    return { reviewPictures: kept(out) };
  });
  for (const a of after) {
    supersededDropped(rt.delivery, sessionId, a.itemId);
    if (a.next && !stopped) followUp(rt, sessionId, a.itemId, { wake: false });
    else if (a.gone.length) tellWaiting(rt, sessionId, { itemId: a.itemId, revision: a.revision, names: a.gone });
  }
}

/**
 * After a restart (restart-sweep.mjs, settleInterrupted), before Delivery’s start: what a record holds of a turn the
 * restart cut off goes, unless its host turn may still be attached (attachable); what reached the agent stays. An ask
 * of a review that’s gone goes, the oldest past ASKS lapse, and one still owed with no turn queues one (followUp),
 * keeping an entry Delivery will reopen, so one ask makes one entry. @param {any} rt
 */
export function pendingDropped(rt) {
  for (const se of /** @type {any[]} */ (Object.values(rt.store.pending.sessions()))) {
    const asking = Object.keys(se.reviewPictures ?? {}).filter((id) => openAsk(se, id));
    if (!asking.length && !holds(se)) continue;
    const onHost = attachable(se, se.remoteTurn?.rtTurn) ? se.remoteTurn.rtTurn : null;
    const gone = asking.filter((id) => !se.threadId || !reviewAt(rt, se.threadId, id));
    rt.sessions.update(se.id, (/** @type {any} */ now) => {
      const records = Object.fromEntries(Object.entries(now.reviewPictures ?? {}).map(([id, r]) => [id, gone.includes(id) ? withoutAsk(r) : r]));
      return { reviewPictures: mapHeld(records, (h) => (h.turn === onHost ? h : null), { drop: true }) };
    });
    lapseAsks(rt, se.id);
    const inbox = rt.delivery.inbox(se.id);
    for (const [id, rec] of Object.entries(/** @type {Record<string, PictureRecord>} */ (sessionNow(rt, se.id)?.reviewPictures ?? {}))) {
      if (!rec?.ask?.names?.length || rec.held?.some((h) => h.turn === onHost)) continue;
      if (!inbox.some((/** @type {any} */ e) => followOf(e, id) === rec.revision && reopens(e))) followUp(rt, se.id, id, { wake: false });
    }
  }
}

/** Whether Delivery’s start leaves an entry waiting: one waiting, or one taken once, which it reopens as a resend (delivery.mjs, start). @param {any} e */
const reopens = (e) => e.state === 'waiting' || (e.state === 'taken' && !e.resend);
