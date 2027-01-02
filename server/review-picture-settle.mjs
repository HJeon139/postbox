// What a turn’s end, and a restart, leave of a session’s records of review pictures (#2581; designs/architecture/
// review-pictures.md, “The record”): what the turn held settles as had once it reached its agent, an ask still owed
// starts the next turn, and what a restart cut off is dropped.

import { followUp, lapseAsks, sessionNow, tellWaiting, withoutAsk } from './review-picture-asks.mjs';
import { attachable, deliveredOf, followOf, holds, kept, mapHeld, missingOf, openAsk, pastSettled, supersededDropped } from './review-picture-record.mjs';
import { reviewAt } from './review-required.mjs';

/** @typedef {import('./review-picture-record.mjs').PictureRecord} PictureRecord */
/** @typedef {import('./review-picture-record.mjs').Held} Held */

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
 * How a turn that carried a review for its ask left it: names still owed, any given, any it had no room for, those
 * lost as it was sent, and whether one of these was lost for the first time.
 * @param {PictureRecord} r @param {Held[]} mine @param {string[]} owed @param {string[]} delivered
 */
function leftBy(r, mine, owed, delivered) {
  const gone = owed.filter((n) => mine.some((h) => h.carried.includes(n) && !delivered.includes(n)));
  return {
    owing: owed.length > 0,
    got: delivered.length > 0,
    short: owed.some((n) => mine.some((h) => h.later?.includes(n))),
    gone,
    fresh: gone.some((n) => !r.ask?.went?.includes(n)),
  };
}

/**
 * Whether a turn short of room starts another for the rest, judged over every review it carried for an ask, as they
 * share its room: it gave a picture, lost none as it was sent, asked for or not, or lost one asked for for the first
 * time. Each leaves fewer, so pictures lost every time don’t start turns without end (#2903).
 * @param {{ got: boolean, fresh: boolean }[]} after @param {Set<string>} missing
 */
const wentOn = (after, missing) => after.some((a) => a.got || a.fresh) || !missing.size;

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
  /** @type {(ReturnType<typeof leftBy> & { itemId: string, revision: number })[]} */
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
      const left = leftBy(r, mine, owed, delivered);
      const went = [...(r.ask?.went ?? []).filter((n) => !left.gone.includes(n)), ...left.gone]; // the last lost, last
      const { held: _, ask, named: _n, filed: _f, ...rest } = r;
      out[id] = {
        ...rest,
        names,
        ...(filed.length ? { filed } : {}),
        ...(named.length ? { named } : {}),
        ...(Object.keys(shas).length ? { shas } : {}),
        ...(held.length ? { held } : {}),
        ...(ask ? { ask: { ...ask, names: owed, ...(went.length ? { went } : {}) } } : {}),
      };
      if (!mine.some((h) => h.asked)) continue;
      after.push({ itemId: id, revision: r.revision, ...left });
    }
    return { reviewPictures: kept(out) };
  });
  const on = wentOn(after, missing);
  for (const a of after) {
    supersededDropped(rt.delivery, sessionId, a.itemId);
    if (a.owing && (a.got || (a.short && on)) && !stopped) followUp(rt, sessionId, a.itemId, { wake: false });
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
