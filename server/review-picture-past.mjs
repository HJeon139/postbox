// A review’s pictures as an earlier revision showed them (#2731; designs/architecture/review-pictures.md, “Earlier
// revisions”): the files that revision had, of those the review still keeps, and what a read asks of them for the
// agent’s next turn where its own answer can’t carry one.

import { picturesAt } from './adapters/turn-pictures.mjs';
import { ASKS, FOLLOW_UPS, keyAfter, turnLives } from './review-picture-asks.mjs';
import { comesAgain, fitWithin, picturesOf } from './review-picture-files.mjs';
import { scopeOf, sessionOf } from './review-picture-had.mjs';
import { recordOf, recordPatch, withinPastAsks, withoutGonePast } from './review-picture-record.mjs';
import { reviewAt } from './review-required.mjs';

/** @typedef {import('./review-picture-record.mjs').PictureRecord} PictureRecord */
/** @typedef {import('./review-picture-record.mjs').TakenPast} TakenPast */

const HOUR = 60 * 60 * 1000;

/**
 * The review as revision `n` showed it: the item with that revision’s files, of those it still keeps (its files and
 * pastFiles), and the names of those it no longer does (lost). A revision’s files are kept with it only where the
 * next one’s differ (review-revisions.mjs, filesOf), so they’re those of the first revision at or after it that kept
 * any, or today’s. @param {any} item @param {number} n @returns {{ it: any, lost: string[] }}
 */
export function atRevision(item, n) {
  const kept = (item.past ?? []).find((/** @type {any} */ e) => e.revision >= n && e.files !== undefined);
  if (!kept) return { it: { ...item, revision: n }, lost: [] };
  const has = [...(item.files ?? []), ...(item.pastFiles ?? [])];
  const then = kept.files.map((/** @type {any[]} */ [name, , sha256]) => ({ name, file: has.find((x) => x.name === name && x.sha256 === sha256) }));
  return {
    it: { ...item, revision: n, files: then.flatMap((/** @type {any} */ f) => (f.file ? [f.file] : [])) },
    lost: then.filter((/** @type {any} */ f) => !f.file).map((/** @type {any} */ f) => String(f.name)),
  };
}

/** The key of the turns started for a review’s pictures of an earlier revision, before their count. @param {string} itemId @param {number} revision */
const pastKey = (itemId, revision) => `review-pictures-earlier ${itemId} ${revision} `;

/**
 * Queues the agent’s next turn for the earlier revision’s pictures a read asked for, unless one already waits, within
 * FOLLOW_UPS, as a turn for the current revision’s is (review-picture-asks.mjs, followUp). Whether or not one starts,
 * the ask stands, and the agent’s next turn carries them. @param {any} rt @param {string} sessionId @param {string} itemId
 * @returns {boolean}  whether a turn waits for them
 */
function followPast(rt, sessionId, itemId) {
  const se = sessionOf(rt, { id: sessionId });
  const past = recordOf(se, itemId)?.past;
  if (!se?.threadId || !past?.names.length) return false;
  const prefix = pastKey(itemId, past.revision);
  if (rt.delivery.waiting(sessionId).some((/** @type {any} */ e) => e.retryId?.startsWith(prefix))) return true;
  const now = Date.now();
  const lately = (se.pictureWakes ?? []).filter((/** @type {number} */ t) => now - t < HOUR);
  const { started, retryId } = keyAfter(rt, sessionId, prefix, past.wakes ?? 0);
  if (started >= FOLLOW_UPS.perRevision || lately.length >= FOLLOW_UPS.perHour) return false;
  const text = `Postbox started this turn for the pictures of revision ${past.revision} of review ${itemId} that your read_message asked for, and none of them came with it. ${picturesAt(itemId, past.revision, past.names)} asks again.`;
  const entry = rt.delivery.send({
    sessionId,
    threadId: se.threadId,
    source: 'check',
    text: 'The pictures you asked for',
    message: { kind: 'notice', text, askedFor: itemId },
    retryId,
  });
  if (entry?.state !== 'waiting' || entry.retryId !== retryId) return false;
  rt.sessions.update(sessionId, (/** @type {any} */ s) => ({
    ...recordPatch(s, itemId, recordOf(s, itemId)?.revision ?? 1, recordOf(s, itemId)?.scope ?? '', (r) =>
      r.past ? { ...r, past: { ...r.past, wakes: started + 1 } } : r,
    ),
    pictureWakes: [...(s.pictureWakes ?? []).filter((/** @type {number} */ t) => now - t < HOUR), now].slice(-FOLLOW_UPS.perHour),
  }));
  return true;
}

/**
 * Asks for these pictures of an earlier revision for the agent’s next turn, where the read’s own answer can’t carry
 * them, and says where that stands. One earlier revision of a review is asked for at a time: another replaces it.
 * Checked after the read’s waits, as an ask for the current revision’s is (askPictures).
 * @param {any} rt @param {any} se @param {any} turn @param {{ live: any, revision: number }} at  the review as it is, and the earlier revision
 * @param {string[]} names @param {{ saves: boolean }} asked  set once the ask is written
 */
export function askPast(rt, se, turn, { live, revision }, names, asked) {
  const list = names.join(', ');
  const again = picturesAt(live.id, revision, names);
  if (!turnLives(rt, se, turn)) return `This turn was stopped, so Postbox asked for none of these: ${list}. ${again} in a later turn asks for them again.`;
  if (!rt.store.writable)
    return `Postbox can’t save an ask for these just now, as it can’t write its store: ${list}. ${again} once it can asks for them again.`;
  let wrote = false;
  /** @type {{ id: string, past: import('./review-picture-record.mjs').PastAsk }[]} */
  let lapsed = [];
  rt.sessions.update(se.id, (/** @type {any} */ now) => {
    const patch = recordPatch(now, live.id, live.revision ?? 1, scopeOf(rt, se), (r) => {
      const same = r.past?.revision === revision ? r.past : null;
      return { ...r, past: { revision, names: [...new Set([...(same?.names ?? []), ...names])], wakes: same?.wakes ?? 0, at: Date.now() } };
    });
    wrote = patch !== null;
    if (!patch) return {};
    // An ask this session left for a review that’s gone since goes now, as nothing else settles it; and past ASKS of
    // them, its oldest lapse, as its asks for the current revision do (lapseAsks).
    const kept = withinPastAsks(
      withoutGonePast(patch.reviewPictures, (id) => !reviewAt(rt, se.threadId, id)),
      ASKS,
      live.id,
    );
    lapsed = kept.lapsed;
    return { reviewPictures: kept.records };
  });
  if (!wrote) return `The review changed while this read ran, so Postbox asked for none of these: ${list}. ${again} asks for them again.`;
  asked.saves = true;
  const said = followPast(rt, se.id, live.id)
    ? `Postbox sends these with your next turn’s message, which starts once this turn ends: ${list}.`
    : `Postbox starts no turn for these just now; your next turn’s message carries them, whatever starts it: ${list}.`;
  return lapsed.length ? `${said}\n${lapsedLine(lapsed)}` : said;
}

/** What a read says of the asks for earlier revisions it let lapse, with the read that asks for each again. @param {{ id: string, past: import('./review-picture-record.mjs').PastAsk }[]} lapsed */
const lapsedLine = (lapsed) =>
  `Postbox let your oldest ${lapsed.length === 1 ? 'ask' : 'asks'} for an earlier revision’s pictures lapse, as more than ${ASKS} waited: ${lapsed
    .map((l) => picturesAt(l.id, l.past.revision, l.past.names))
    .join(', ')} ${lapsed.length === 1 ? 'asks' : 'ask'} again.`;

/**
 * The earlier revisions’ pictures a session’s reads asked for, each review as that revision showed it.
 * @param {any} rt @param {any} se @returns {{ where: string, it: any, names: string[] }[]}
 */
export function pastDue(rt, se) {
  const records = /** @type {Record<string, PictureRecord>} */ (sessionOf(rt, se)?.reviewPictures ?? {});
  return Object.entries(records).flatMap(([id, r]) => {
    const at = r?.past?.names.length ? reviewAt(rt, se.threadId, id) : null;
    return at && r.past ? [{ where: at.where, it: atRevision(at.it, r.past.revision).it, names: r.past.names }] : [];
  });
}

/**
 * Fits what reads asked for of earlier revisions into what’s left of a turn’s room, after its current pictures: each
 * is given, or named with why, as the current revision’s are, and one the review no longer keeps is said lost.
 * @param {any} rt @param {any} se @param {{ given: any[], left: any[], taken: any[] }} out
 * @param {{ count: number, bytes: number }} room @param {{ remote: boolean, checks?: import('./review-picture-files.mjs').Checks }} o
 */
export async function fitPast(rt, se, out, room, { remote, checks }) {
  for (const { where, it, names } of pastDue(rt, se)) {
    const list = picturesOf(rt.assets, where, it).filter((p) => names.includes(p.name));
    const { given, left } = await fitWithin(rt.store, where, it, list, room, { files: !remote, checks });
    const lost = names.filter((n) => !list.some((p) => p.name === n));
    out.given.push(...given);
    out.left.push(...left.map((l) => ({ ...l, past: true })));
    /** @type {TakenPast} */
    const taken = {
      itemId: it.id,
      revision: it.revision,
      carried: given.map((p) => p.name),
      omitted: left.filter((l) => !comesAgain(l.why)).map((l) => ({ name: l.name, why: l.why })),
      asked: true,
      past: true,
      ...(lost.length ? { lost } : {}),
    };
    out.taken.push(taken);
  }
}
