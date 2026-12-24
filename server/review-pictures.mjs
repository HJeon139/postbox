// A review’s pictures for the agents asked to review it (#2581). read_message gives a review’s Markdown, where a picture
// is only its name, and a reviewer that never opened the file could approve a picture it hadn’t seen. So the turn of an
// agent that owes a review its word carries the pictures of the review’s current revision, once a revision, and only
// those whose bytes changed since one it had (review-picture-earlier.mjs; it names the rest as given then): as images
// where its backend takes them with the message (capabilities.promptImages), and as files it’s told to open where it
// doesn’t (server/adapters/turn-pictures.mjs). read_message on the review returns them too, as images to a backend that
// sees them in a tool’s result (capabilities.images), on a host too when its daemon and shim carry them (the tool’s
// `images`, shared/remote-protocol.mjs), and by path to the others here. Where a read has no route for them (a host
// whose agent sees no image in a tool’s result, or whose Postbox there is older, or a file the turn can’t open), the
// read asks for them (pictureAsks), and the agent’s next turn, which the ask starts, carries them as an owed review’s
// do. Both keep to REVIEW_PICTURES: each picture as it is (review-picture-files.mjs), and the ones past the limits
// named, with how to fetch them, or plainly that there’s no way to. A read gives only pictures its reader hasn’t had,
// and names the rest; one that names pictures (read_message’s pictures, #2581 round 13) gives those whatever it had,
// so an agent that lost one, as to a compaction, can look at it again.
// What each reviewer got of each review, and what its reads asked for, is one record on its session
// (review-picture-record.mjs), of the backend’s conversation it went into (its backend and host, scopeOf), so a restart
// doesn’t send them again and a switch to another backend does. Its names are what reached the agent; what a turn
// carries is held apart (held) until the turn reached its agent (picturesSettled). What a read in it returned is the
// turn’s own, in memory (picturesRead), and its reader’s on the record too (readNoted, #2581 round 13), so no reread
// and no later turn gives them again. Postbox can’t see a tool’s answer reach the agent (a local MCP response can be
// lost after it’s written, server/index.mjs; a host’s reply after a reconnect), so a read’s line says how to get one
// again, and read_message’s pictures gives the ones it names whatever was had. A turn’s message settles only once it
// reached its agent. One stopped or failed before it reached its agent gives
// back what it held (picturesBack); one a restart cut off is dropped (pendingDropped), unless its host turn may still
// be attached (attachable), whose attached turn settles it (picturesReattached), or whose abandoning releases it
// (picturesAbandoned).

import { stat } from 'node:fs/promises';
import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { REMOTE_LIMITS } from '../shared/remote-protocol.mjs';
import { owes } from '../shared/review-states.mjs';
import { formatMessage } from './adapters/guide.mjs';
import { pathsAtHandoff, pictureParts } from './adapters/turn-pictures.mjs';
import { askAgain, followKey } from './review-picture-asks.mjs';
import { earlierOf } from './review-picture-earlier.mjs';
import { carriable, comesAgain, copiesOf, fitWithin, grantTo, picturesOf } from './review-picture-files.mjs';
import { gotOf, scopeOf, sessionOf } from './review-picture-had.mjs';
import { openAsk, recordOf, recordPatch } from './review-picture-record.mjs';
import { openReviewsIn, reviewAt } from './review-required.mjs';

/** @typedef {import('./review-picture-files.mjs').Picture} Picture */
/** @typedef {import('./review-picture-files.mjs').Left} Left */
/** @typedef {import('./review-picture-record.mjs').Held} Held */
/** @typedef {import('./review-picture-record.mjs').PictureRecord} PictureRecord */
/**
 * How a turn’s backend takes the pictures (capabilities.promptImages): 'parts', their bytes as content parts of the
 * message itself (Claude Code); 'paths', files it opens with the message (Codex’s localImage); 'files', files the
 * message names for the agent to open with its file tool (Kiro, Antigravity). @typedef {'parts' | 'paths' | 'files'} PicturesAs
 */
/**
 * What a turn takes of one review: its revision; the pictures it carries (carried) and those it only names, with all
 * there is of them (omitted, each with why), so neither is looked at again until its next revision; whether a read
 * asked for it (asked); and those left for room (later). Held on the record as it is (noteHeld).
 * And the hash of each it carries (shas), and those unchanged since an earlier revision that it only names (earlier).
 * @typedef {{ itemId: string, revision: number, carried: string[], omitted: { name: string, why: string }[], asked?: boolean, later?: string[], shas?: Record<string, string>, earlier?: import('./review-picture-earlier.mjs').Earlier[] }} Taken
 */

/**
 * What a batch asks for again, by review, at the revision a review moved to while it was fitted (handedOff): kept here,
 * beside the batch and out of what goes to the adapter, until the batch’s abort-checked handoff saves it (askedAgain),
 * so a turn stopped during either fit asks for nothing. @type {WeakMap<object, Map<string, { it: any, names: string[] }>>}
 */
const AGAIN = new WeakMap();

/**
 * Notes on the record what a turn holds of the review (Taken), merged with what the same turn noted before, until the
 * turn reached its agent. A record of a newer revision is left as it is. @param {any} rt @param {string} sessionId
 * @param {Taken & { scope: string, turn: string, filed?: boolean }} got
 */
function noteHeld(rt, sessionId, { itemId, revision, scope, turn, carried, omitted = [], later = [], asked, filed, shas = {}, earlier = [] }) {
  rt.sessions.update(
    sessionId,
    (/** @type {any} */ now) =>
      recordPatch(now, itemId, revision, scope, (r) => {
        const mine = (/** @type {Held} */ h) => h.turn === turn;
        const had = (r.held ?? []).find(mine);
        const union = (/** @type {string[]} */ a = [], /** @type {string[]} */ b = []) => [...new Set([...a, ...b])];
        const named = [...(had?.omitted ?? []), ...omitted].filter((o, i, all) => all.findIndex((x) => x.name === o.name) === i);
        /** @type {Held} */
        const h = {
          turn,
          carried: union(had?.carried, carried),
          ...(named.length ? { omitted: named } : {}),
          ...(later.length ? { later: union(had?.later, later) } : {}),
          ...(asked || had?.asked ? { asked: true } : {}),
          ...(filed || had?.filed ? { filed: true } : {}),
          ...(Object.keys(shas).length ? { shas: { ...had?.shas, ...shas } } : {}),
          ...(earlier.length || had?.earlier
            ? { earlier: [...(had?.earlier ?? []), ...earlier].filter((e, i, all) => all.findIndex((x) => x.name === e.name) === i) }
            : {}),
        };
        return { ...r, held: [...(r.held ?? []).filter((x) => !mine(x)), h] };
      }) ?? {},
  );
}

/**
 * The reviews in the agent’s conversation, its topic threads too, that wait on its word now (openReviewsIn, owes, which
 * decides it for the delivery’s asks too: review-turns.mjs, checkAsks). One it has answered, or that’s closed, doesn’t.
 * And those whose pictures a read of it asked for, whoever’s word they wait on, open or closed, found from the
 * session’s own record of its asks (reviewAt), at most ASKS of them.
 * @param {any} rt @param {any} se @returns {{ where: string, it: any, asked: boolean, at: number }[]}
 */
function askedOf(rt, se) {
  const now = sessionOf(rt, se);
  const owed = openReviewsIn(rt, se.threadId).filter(({ it }) => owes(it, se.personaId));
  const asks = Object.keys(now?.reviewPictures ?? {})
    .filter((id) => openAsk(now, id) && !owed.some(({ it }) => it.id === id))
    .flatMap((id) => reviewAt(rt, se.threadId, id) ?? []);
  return [...owed, ...asks].map(({ where, it }) => {
    const ask = openAsk(now, it.id);
    return { where, it, asked: ask !== null, at: ask?.at ?? 0 };
  });
}

/**
 * The order a turn fits its reviews in: first those whose follow-up entries it took (the reviews whose asks started
 * it), in the order it took them; then the others a read asked for, the newest ask first; then those it owes its word
 * on. So an older ask, past its count, never crowds out the review that started the turn. @param {any} rt @param {any} se
 * @template {{ it: any, asked: boolean, at: number }} D @param {any} turn @param {D[]} due @returns {D[]}
 */
function inOrder(rt, se, turn, due) {
  const started = (rt.delivery.takenBy?.(se.id, turn.id) ?? []).flatMap((/** @type {any} */ e) =>
    due.filter((d) => e.retryId?.startsWith(followKey(d.it.id, d.it.revision ?? 1))).map((d) => d.it.id),
  );
  const rank = (/** @type {{ it: any, asked: boolean }} */ d) => {
    if (started.includes(d.it.id)) return 0;
    return d.asked ? 1 : 2;
  };
  return [...due].sort((a, b) => rank(a) - rank(b) || started.indexOf(a.it.id) - started.indexOf(b.it.id) || b.at - a.at);
}

/** What a host turn’s message line holds beside its pictures, past the prompt’s text: their captions, the line’s JSON. */
const LINE_MARGIN = 64 * 1024;

/**
 * What a turn may carry of pictures: REVIEW_PICTURES, and on a host what its start can still carry. Pictures that go as
 * parts of the message go in its one stdin file (REMOTE_LIMITS.fileBytes), as base64, beside the prompt; the others go
 * in the turn’s folder beside the person’s own files (server/remote/attachments.mjs).
 * @param {any} message @param {(a: any) => string | null} pathOf @param {{ remote: boolean, as: PicturesAs }} o
 */
async function roomFor(message, pathOf, { remote, as }) {
  if (!remote) return { count: REVIEW_PICTURES.count, bytes: REVIEW_PICTURES.bytes };
  if (as === 'parts') {
    const text = Buffer.byteLength(JSON.stringify(formatMessage(message, pathOf))) + LINE_MARGIN;
    return { count: REVIEW_PICTURES.count, bytes: Math.max(0, Math.min(REVIEW_PICTURES.bytes, Math.floor(((REMOTE_LIMITS.fileBytes - text) * 3) / 4))) };
  }
  const files = (Array.isArray(message?.attachments) ? message.attachments : []).map((a) => pathOf(a)).filter(Boolean);
  const sizes = await Promise.all(
    files.map((f) =>
      stat(/** @type {string} */ (f)).then(
        (s) => s.size,
        () => 0,
      ),
    ),
  );
  const used = sizes.reduce((a, b) => a + b, 0);
  return {
    count: Math.max(0, Math.min(REVIEW_PICTURES.count, REMOTE_LIMITS.attachments - files.length)),
    bytes: Math.max(0, Math.min(REVIEW_PICTURES.bytes, REMOTE_LIMITS.attachmentsBytes - used)),
  };
}

/**
 * The reviews whose pictures a turn owes its agent: those that ask it, or that a read asked for, with a picture of their
 * current revision it hasn’t had in this conversation, such as one a turn before left out for room. None for a command
 * or an attach, whose message is the prompt as it is. @param {any} rt @param {any} se @param {any} turn @param {any} message
 */
function dueOf(rt, se, turn, message) {
  if (message.slash || typeof message.attach === 'string' || turn.summarizeTo) return [];
  return askedOf(rt, se).filter(({ where, it }) => {
    const got = gotOf(rt, se, it);
    // One unchanged since an earlier revision is due once, to be named as given then (the owner’s changed-only rule).
    return (
      !got || picturesOf(rt.assets, where, it).some((p) => !got.has(p.name)) || earlierOf(recordOf(sessionOf(rt, se), it.id), it, scopeOf(rt, se)).length > 0
    );
  });
}

/**
 * Whether a turn has pictures to carry, or here files of them to let its agent read (grantsOf), read at once: a turn
 * with none starts its adapter without waiting a tick, as it did before (#1797’s tests stop a turn the moment it starts). @param {any} rt @param {any} se @param {any} turn @param {any} message
 * @param {string | null} [hostId]
 */
export const picturesDue = (rt, se, turn, message, hostId = null) =>
  dueOf(rt, se, turn, message).length > 0 || (!hostId && grantsOf(rt, se, rt.adapters.get(rt.personas.forSession(se)?.backend)).length > 0);

/** Whether a read_message of this session’s agent can return pictures: as images, or as files it opens by path. @param {any} rt @param {any} se @param {boolean} remote */
function readable(rt, se, remote) {
  const caps = rt.adapters.get(rt.personas.forSession(se)?.backend)?.capabilities;
  return caps?.images === true || (!remote && caps?.promptImages === 'paths');
}

/**
 * The pictures a turn carries to its agent: those of each review that asks it, or that a read asked for, that it hasn’t
 * had, and what it takes of each review (taken), which notePictures records once the turn is handed to its adapter.
 * Nothing is noted here: a Stop meanwhile ends the turn with nothing to give back. Null when there are none, or when the
 * turn is a command or an attach, whose message is the prompt as it is. @param {any} rt @param {any} se @param {any} turn
 * @param {any} message @param {{ pathOf: (a: any) => string | null, remote: boolean, as: PicturesAs, checks?: import('./review-picture-files.mjs').Checks }} o
 *   as: how the backend takes them; checks: the copies this turn’s start has checked
 * @returns {Promise<{ as: PicturesAs, given: Picture[], left: Left[], taken: Taken[], scope: string, readable: boolean, missing?: { itemId: string, name: string }[] } | null>}
 */
export async function turnPictures(rt, se, turn, message, { pathOf, remote, as, checks }) {
  const due = dueOf(rt, se, turn, message);
  if (!due.length) return null;
  const room = await roomFor(message, pathOf, { remote, as });
  const out = {
    as,
    given: /** @type {Picture[]} */ ([]),
    left: /** @type {Left[]} */ ([]),
    taken: /** @type {Taken[]} */ ([]),
    scope: scopeOf(rt, se),
    readable: readable(rt, se, remote),
  };
  AGAIN.set(out, new Map());
  // A review that moved on while it was fitted is fitted once more, from its new revision (handedOff).
  const wheres = new Map(due.map((d) => [d.it.id, d.where]));
  for (let pass = 0, order = /** @type {{ where: string, it: any }[]} */ (inOrder(rt, se, turn, due)); pass < 2 && order.length; pass++) {
    for (const d of order) await fitOne(rt, se, out, d, room, { remote, checks });
    const again = handedOff(rt, se, out, wheres, room);
    order = pass ? [] : again;
  }
  // After both fits’ waits: a turn stopped during either asks for nothing again, as nothing of it was saved yet.
  turn.abort?.signal.throwIfAborted();
  if (out.taken.length) return out;
  askedAgain(rt, se, out);
  return null;
}

/**
 * Saves what the batch asks for again (AGAIN), each at the revision it was fitted for, once the turn passed its last
 * Stop check: a review that moved on since is left to its newer record (recordPatch). @param {any} rt @param {any} se
 * @param {{ scope: string }} out
 */
function askedAgain(rt, se, out) {
  const again = AGAIN.get(out);
  AGAIN.delete(out);
  for (const { it, names } of again?.values() ?? []) askAgain(rt, se.id, it, names, out.scope);
}

/**
 * Fits one review’s pictures into what’s left of the turn’s room, from one copy of the review taken before any wait
 * (its revision with it), so nothing it gives or names is of another revision than the one it says. @param {any} rt @param {any} se
 * @param {{ given: Picture[], left: Left[], taken: Taken[] }} out @param {{ where: string, it: any }} d
 * @param {{ count: number, bytes: number }} room @param {{ remote: boolean, checks?: import('./review-picture-files.mjs').Checks }} o
 */
async function fitOne(rt, se, out, { where, it: live }, room, { remote, checks }) {
  const it = { ...live, revision: live.revision ?? 1 };
  const got = gotOf(rt, se, it) ?? new Set();
  // What a read asked for goes first, then the rest the agent hasn’t had: what the session’s ask owes, and what this
  // batch asks for again of the revision it fits (AGAIN), which no record holds yet.
  const again = AGAIN.get(out)?.get(it.id);
  const mine = again && (again.it.revision ?? 1) === it.revision ? again.names : [];
  const owed = [...new Set([...(openAsk(sessionOf(rt, se), it.id)?.names ?? []), ...mine])];
  const all = picturesOf(rt.assets, where, it).filter((p) => !got.has(p.name) || mine.includes(p.name));
  const list = [...all.filter((p) => owed.includes(p.name)), ...all.filter((p) => !owed.includes(p.name))];
  // Here, a picture no turn carries gets a file the agent may open; on a host there’s none.
  const { given, left } = list.length ? await fitWithin(rt.store, where, it, list, room, { files: !remote, checks }) : { given: [], left: [] };
  out.given.push(...given);
  out.left.push(...left);
  // What it has of the review after this turn: the pictures given, and those named with all there is of them; one left
  // out for room comes with its next turn. One with none is noted too, so it isn’t looked at again until its next revision.
  const later = left.filter((l) => comesAgain(l.why)).map((l) => l.name);
  // Those unchanged since an earlier revision aren’t sent again: the turn names them as given then.
  const earlier = earlierOf(recordOf(sessionOf(rt, se), it.id), it, scopeOf(rt, se)).filter((e) => !mine.includes(e.name));
  out.taken.push({
    itemId: it.id,
    revision: it.revision,
    carried: given.map((p) => p.name),
    shas: Object.fromEntries(given.map((p) => [p.name, p.sha256])),
    ...(earlier.length ? { earlier } : {}),
    omitted: left.filter((l) => !comesAgain(l.why)).map((l) => ({ name: l.name, why: l.why })),
    ...(owed.length ? { asked: true } : {}),
    ...(later.length ? { later } : {}),
  });
}

/**
 * The batch as it’s handed off, checked against each review’s revision now: one that moved on while it was fitted goes
 * from the batch whole (its pictures, what it named, its Taken), and the room it took is free again. One a read asked
 * for is asked for again at its new revision, in the batch’s memory (AGAIN), and fitted from it once more, so the turn
 * that ask started carries the new pictures; nothing is saved until the handoff (askedAgain). Returns those that moved
 * and are due again, or asked for again. @param {any} rt @param {any} se
 * @param {{ given: Picture[], left: Left[], taken: Taken[], scope: string }} out @param {Map<string, string>} wheres
 * @param {{ count: number, bytes: number }} room
 */
function handedOff(rt, se, out, wheres, room) {
  const at = (/** @type {string} */ id) => /** @type {string} */ (wheres.get(id));
  const now = (/** @type {string} */ id) => rt.store.pending.item(at(id), id);
  const ids = new Set(out.taken.filter((t) => (now(t.itemId)?.revision ?? 1) !== t.revision).map((t) => t.itemId));
  if (!ids.size) return [];
  for (const p of out.given.filter((x) => ids.has(x.itemId))) [room.count, room.bytes] = [room.count + 1, room.bytes + p.size];
  const asked = out.taken.filter((t) => ids.has(t.itemId) && t.asked).map((t) => t.itemId);
  [out.given, out.left, out.taken] = [
    out.given.filter((p) => !ids.has(p.itemId)),
    out.left.filter((l) => !ids.has(l.itemId)),
    out.taken.filter((t) => !ids.has(t.itemId)),
  ];
  const again = /** @type {Map<string, { it: any, names: string[] }>} */ (AGAIN.get(out));
  for (const id of ids) again.delete(id);
  for (const id of asked) {
    const names = now(id) ? picturesOf(rt.assets, at(id), now(id)).map((p) => p.name) : [];
    if (names.length) again.set(id, { it: now(id), names });
  }
  const due = new Set(dueOf(rt, se, {}, {}).map((d) => d.it.id));
  return [...ids].filter((id) => (due.has(id) || again.has(id)) && now(id)).map((id) => ({ where: at(id), it: now(id) }));
}

/**
 * Saves what the batch asks for again (askedAgain), then records on each review’s record what the turn carries of it, held by the turn until it reached its agent, and keeps
 * the batch for its adapter, which notes on it a picture whose file was gone as it sent it (missing). Called once its
 * pictures are ready, after the Stop check: a turn stopped while they were made ready records nothing, one stopped or
 * failed after gives them back (picturesBack), and one a restart cut off is dropped, unless it goes on on its host
 * (pendingDropped). @param {any} rt @param {any} se @param {any} turn @param {{ taken: Taken[], scope: string, as?: PicturesAs }} pics
 */
function notePictures(rt, se, turn, pics) {
  turn.abort?.signal.throwIfAborted();
  askedAgain(rt, se, pics);
  // A batch for a backend that opens files (as: files) gives them as files, which Postbox can’t see it open.
  for (const t of pics.taken) noteHeld(rt, se.id, { ...t, scope: pics.scope, turn: turn.id, ...(pics.as === 'files' ? { filed: true } : {}) });
  turn.picturesOut = [...(turn.picturesOut ?? []), pics];
}

/**
 * The turn’s message with the pictures it carries (turnPictures), for its adapter: the message itself when there are
 * none. Here, the checked copies of the pictures of the reviews that ask it join what the agent may read first
 * (grantsOf), and each one’s file, and the file of each one too large for a turn, joins what the agent may read
 * (ctx.readFiles), for a backend that opens it, as the message’s attachments do, and the turn keeps them, so a read
 * gives no path it can’t open (readPictures); a host turn reads its own copies of them, as it does theirs (turn-run.mjs).
 * A picture that goes as a part of the message gets no file: its bytes are in it. A turn written into a live Claude Code
 * process (live) holds its grants with no Read rule, as a rule would make its arguments differ from the process’s and
 * keep the message out (claude-admit.mjs) until the process exits; permission_prompt allows those reads (grantedRead).
 * @param {any} rt @param {any} se @param {any} turn @param {any} message @param {any} ctx
 * @param {{ adapter: any, hostId: string | null, live?: boolean }} o
 */
export async function withTurnPictures(rt, se, turn, message, ctx, { adapter, hostId, live = false }) {
  // Each copy is checked once for this start, whether a grant or the fitting asks first; its bytes are checked again
  // where they’re read (verifiedBytes, verifiedSync).
  /** @type {import('./review-picture-files.mjs').Checks} */
  const checks = new Map();
  const rules = !live;
  if (!hostId) grantTo(turn, ctx, await copiesOf(rt.store, grantsOf(rt, se, adapter), checks), { rules });
  turn.abort?.signal.throwIfAborted();
  const as = /** @type {PicturesAs} */ (adapter?.capabilities?.promptImages ?? 'files');
  const pictures = await turnPictures(rt, se, turn, message, { pathOf: ctx.pathOf ?? (() => null), remote: Boolean(hostId), as, checks });
  if (!pictures) return message;
  notePictures(rt, se, turn, pictures);
  if (!hostId)
    grantTo(
      turn,
      ctx,
      [...(as === 'parts' ? [] : pictures.given), ...pictures.left].flatMap((p) => (p.path && p.copy ? [{ path: p.path, copy: p.copy }] : [])),
      { rules },
    );
  const out = { ...message, pictures };
  // Claude’s parts are made now, before any prompt is written, here or on a host (where prepare records what they left
  // out before the host turn), so the prompt says what they left out (turn-pictures.mjs, picturesNote). Here, the other
  // pictures’ paths are resolved now, once, so the text and the inputs agree (pathsAtHandoff); a host turn’s are read
  // once, in carryAttachments.
  pictureParts(out);
  if (!hostId) ctx.pathOf = pathsAtHandoff(out, ctx.pathOf ?? (() => null));
  return out;
}

/**
 * The pictures of the reviews that ask the agent here, or that a read asked for, whose typed copies its turn may read
 * (ctx.readFiles), whichever turn carried them: a backend that opens a picture with its file tool may read only the
 * files its turn names at its start (Kiro’s agent file, Antigravity’s hook), and its review may take more than the turn
 * that got the pictures. All of them for a backend whose read gives a path; for one that sees a read’s images (Claude
 * Code) only those no read carries as an image (carriable), whose path the read names instead. Each is a copy made, or
 * found, and checked (copiesOf), never a path predicted for a file not there; the turn keeps them (grantTo), so a read
 * gives no path it can’t open (readPictures). @param {any} rt @param {any} se @param {any} adapter
 */
function grantsOf(rt, se, adapter) {
  const images = adapter?.capabilities?.images === true;
  return askedOf(rt, se).flatMap(({ where, it }) =>
    picturesOf(rt.assets, where, it)
      .filter((p) => !images || !carriable(p))
      .map((p) => ({ where, it, p })),
  );
}
