// read_message on a review (#2581): the pictures of the revision it read that its reader hasn’t had, or those it names
// (pictures), as images or by path; where it has no route for them, it asks, and the next turn carries them
// (designs/architecture/review-pictures.md, “Reads”).

import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { picturesFollowLine } from '../shared/remote-protocol-parts.mjs';
import { answersWithImages, pictureOpener } from './adapters/tool-pictures.mjs';

import { leftLines, notFoundLines, picturesAgain, picturesAt, showAgain, UNKEPT } from './adapters/turn-pictures.mjs';
import { READ_ITEM } from './read-message.mjs';
import { askPictures, turnLives } from './review-picture-asks.mjs';
import { carriable, comesAgain, fitWithin, picturesOf, verifiedBytes, verifiedFile } from './review-picture-files.mjs';
import { grantTo, holdCopies, mayOpen, opensGranted } from './review-picture-grants.mjs';
import { gotOf, picturesRead, scopeOf, sessionOf } from './review-picture-had.mjs';
import { askPast, atRevision } from './review-picture-past.mjs';
import { deliveredOf, missingOf, readNoted, recordOf } from './review-picture-record.mjs';

/** @typedef {import('./review-picture-files.mjs').Picture} Picture */
/** @typedef {{ th: string, it: any, list: any[], asked: { saves: boolean }, checks: import('./review-picture-files.mjs').Checks, live: any, named?: boolean }} ReadAt */

/**
 * read_message’s answer with the pictures of the review it read: the ones its reader hasn’t had first, as images to a
 * backend that sees them in a tool’s result and by path to the others, within REVIEW_PICTURES, and the rest named. The
 * review is the one the answer read (read-message.mjs, READ_ITEM), so its text and its pictures are of one revision.
 * @param {any} rt @param {any} se @param {any} turn @param {{ id?: unknown, from?: unknown, cursor?: unknown, version?: unknown, pictures?: unknown }} args @param {any} answer  readMessage’s
 * @param {{ hostImages?: boolean }} [o]  hostImages: the call came from a host whose daemon and shim carry a tool’s images
 */
export function withReviewPictures(rt, se, turn, args, answer, o = {}) {
  // A review with a journal (a comment or a verdict on it) is read from it, so its answer comes later (read-message.mjs).
  if (answer instanceof Promise) return answer.then((a) => withReviewPictures(rt, se, turn, args, a, o));
  const pictures = args?.pictures;
  if (pictures !== undefined && !(Array.isArray(pictures) && pictures.length && pictures.every((n) => typeof n === 'string')))
    return { ok: false, message: 'pictures takes the names of a review’s pictures, such as ["chart.png"].' };
  if (!answer?.ok) return answer;
  const at = answer[READ_ITEM];
  // A later page of a long read carries none: the first page gives them, and a read that named some is told so.
  if (args?.from || args?.cursor) return at && pictures ? { ...answer, message: `${answer.message}\n\n${LATER_PAGE}` } : answer;
  // A review’s version is an earlier revision, whose pictures it gives; an app’s is its code’s (read-message.mjs).
  if (at && args?.version !== undefined && args.version !== null && args.version !== (at.item.revision ?? 1))
    return earlierRead(rt, se, turn, at, { version: args.version, pictures }, answer, o);
  const list = at ? picturesOf(rt.assets, at.threadId, at.item) : [];
  if (pictures && !list.length) return { ...answer, message: `${answer.message}\n\n[Postbox] This item has no pictures, so pictures gives none.` };
  // Any other read answers as it did, at once.
  return list.length ? readPictures(rt, se, turn, at, list, answer, { ...o, pictures }) : answer;
}

/** What a read of a later page that names pictures says: none come with it. */
const LATER_PAGE = '[Postbox] pictures come with a review’s first page, so this read gives none: the same read without from or cursor gives them.';

/**
 * A read of a review that names an earlier revision (version): the pictures it names as that revision showed them,
 * from the files the review still keeps, by the routes a current one takes, or, naming none, which that revision
 * showed. Its text is the current revision’s, and the read says so. The record keeps nothing of them: they aren’t the
 * current revision’s. @param {any} rt @param {any} se @param {any} turn @param {{ threadId: string, item: any }} at
 * @param {{ version: unknown, pictures?: string[] }} asked @param {any} answer @param {{ hostImages?: boolean }} o
 */
function earlierRead(rt, se, turn, at, { version, pictures }, answer, o) {
  const now = at.item.revision ?? 1;
  const say = (/** @type {string} */ line) => ({ ...answer, message: `${answer.message}\n\n[Postbox] ${line}` });
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > now)
    return say(`This review has revisions 1 to ${now}, so that version gives no pictures. This text is revision ${now}’s.`);
  const { it, lost } = atRevision(at.item, version);
  const all = picturesOf(rt.assets, at.threadId, it);
  const head = `This text is revision ${now}’s: version gives an earlier revision’s pictures, not its text.`;
  const own = at.item.sessionId === se.id;
  const unkept = (/** @type {string[]} */ names) =>
    names.length ? ` Revision ${version}’s ${names.join(', ')} can’t be had again, as ${UNKEPT}; ${showAgain(names, { own })}` : '';
  if (!pictures) {
    const names = all.map((p) => p.name);
    const shown = names.length
      ? `Revision ${version} showed these pictures: ${names.join(', ')}. ${picturesAt(it.id, version, names.slice(0, 1))} gives one as it was then.`
      : `Revision ${version} showed no pictures Postbox still keeps.`;
    return say(`${head} ${shown}${unkept(lost)}`);
  }
  const gone = pictures.filter((n) => lost.includes(n));
  const kept = pictures.filter((n) => !lost.includes(n));
  const lead = `[Postbox] ${head}${unkept(gone)}`;
  if (!kept.length) return { ...answer, message: `${answer.message}\n\n${lead}` };
  return readPictures(rt, se, turn, at, all, { ...answer, message: `${answer.message}\n\n${lead}` }, { ...o, pictures: kept, past: it });
}

/**
 * The answer with the review’s pictures its reader hasn’t had at this revision: those it has (gotOf) are only named,
 * so a reread, or a read in the turn that carried them, sends no picture again, nor asks for one. A review updated while the read ran gives
 * none, rather than pictures of another revision than its text: the agent reads it again. A picture whose file went
 * while it was read is named, with the read that returns it, and the rest still come. @param {any} rt @param {any} se
 * @param {any} turn @param {{ threadId: string, item: any }} at @param {any[]} all @param {any} r
 * @param {{ hostImages?: boolean, pictures?: string[], past?: any }} o  past: the review at an earlier revision
 */
async function readPictures(rt, se, turn, { threadId: th, item }, all, r, o) {
  // The review as this read read it, its revision with it, whatever an update does to it meanwhile; or as an earlier
  // revision showed it, which no update changes.
  const it = o.past ?? { ...item, revision: item.revision ?? 1 };
  const again = o.past ? picturesAt(it.id, it.revision, o.pictures ?? []) : `read_message { id: "${it.id}" } again`;
  const moved = () => (o.past ? '' : movedNote(rt, th, it, again));
  const asked = { saves: false };
  const with_ = answerWith(r, asked);
  if (moved()) return with_(moved());
  const pick = picked(rt, se, it, all, o.pictures);
  if ('line' in pick) return with_(pick.line);
  const { list, had } = pick;
  const note = (/** @type {string[]} */ lines, /** @type {any} */ extra = {}) => with_([...(had.length ? [hadLine(it, had)] : []), ...lines].join('\n'), extra);
  if (!list.length) return note([]);
  const caps = rt.adapters.get(rt.personas.forSession(se)?.backend)?.capabilities;
  const remote = Boolean(turn?.remote);
  const images = answersWithImages(caps, { remote }) && (!remote || o.hostImages === true);
  const checks = holdCopies();
  try {
    const at = { th, it, list, asked, checks, live: o.past ? item : null, named: Boolean(o.pictures) };
    // On a host, a read gives no file: only images in its answer, where the agent’s backend sees them and Postbox there
    // carries them; else its next turn does.
    if (remote && !images) return note([await askedNote(rt, se, turn, at, hostWhy(caps))]);
    const fitted = await fitWithin(rt.store, th, it, list, { count: REVIEW_PICTURES.count, bytes: REVIEW_PICTURES.bytes }, { files: !remote, checks });
    if (moved()) return with_(moved());
    // A backend that opens a picture with its file tool (Kiro, Antigravity) may read only what its turn was let read at its
    // start (grantsOf, withTurnPictures): the pictures of the reviews that ask it, or that a read asked for. Another
    // review’s it can’t open in this turn, so they’re asked for, and its next turn lets it. One that goes as an image in
    // the answer needs no file (fittedRead).
    const opens = opensGranted(caps, images);
    // Any other backend is given a path at once, and its turn holds that copy as it holds those it named at its start,
    // so opening it raises no permission card where its harness asks Postbox (permission-prompt.mjs, grantedRead). A
    // read on a host fitted no file, so it has none to hold.
    if (!opens && turn?.id) grantTo(turn, {}, copiesIn([...(images ? [] : fitted.given), ...fitted.left]), { rules: false });
    return await fittedRead(rt, se, turn, { at, fitted, images, opens, again, moved, with_, note });
  } finally {
    checks.release();
  }
}

/** What a reader opens a picture’s file with. @param {any} rt @param {any} se */
const openerFor = (rt, se) => pictureOpener(rt.adapters.get(rt.personas.forSession(se)?.backend)?.capabilities);

/** The checked copies among what a read fitted: each with its path and the file it was checked as. @param {{ path?: string, copy?: any }[]} fitted */
const copiesIn = (fitted) => fitted.flatMap((p) => (p.path && p.copy ? [{ path: p.path, copy: p.copy }] : []));

/**
 * The rest of a read, once its pictures are fitted (readPictures): it gives those its agent may open, checked again,
 * asks for those it may not, and keeps on its turn what it gave and named (picturesRead).
 * @param {any} rt @param {any} se @param {any} turn
 * @param {{ at: ReadAt, fitted: { given: any[], left: any[] }, images: boolean, opens: boolean, again: string, moved: () => string, with_: (note: string, extra?: any) => any, note: (lines: string[], extra?: any) => any }} o
 */
async function fittedRead(rt, se, turn, { at, fitted, images, opens, again, moved, with_, note }) {
  const { it } = at;
  const may = (/** @type {{ path?: string, copy?: any }} */ at) => !opens || mayOpen(turn, at);
  const comes = (/** @type {{ path?: string, copy?: any }} */ p) => images || may(p);
  const later = [...fitted.given.filter((p) => !comes(p)), ...fitted.left.filter((l) => l.path && !may(l))];
  if (later.length && !fitted.given.some(comes) && !fitted.left.some((l) => l.path && may(l))) return note([await askedNote(rt, se, turn, at, CLOSED)]);
  const { given, gone, parts } = await checked(fitted.given.filter(comes), images);
  const left = fitted.left.filter((l) => !l.path || may(l));
  const names = later.map((l) => l.name);
  const lines = [...givenLines(it.revision, given, images, openerFor(rt, se)), ...(names.length ? await askedLines(rt, se, turn, at, names) : [])];
  // After the read’s last wait: a turn stopped, or ended, while it checked the files, or a review that moved on, gets
  // none of them, and keeps nothing of them.
  const late = moved() || (turnLives(rt, se, turn) ? '' : stoppedNote(again));
  if (late) return with_(late);
  // Given as images, or by path as files to open, which Postbox can’t see it open: so is one it names with the path of
  // a copy its turn may open (left keeps no other path). The record and the turn keep one given as a file out of
  // what was only named (readNoted, picturesRead).
  const read = given.map((p) => p.name);
  const named = left.filter((l) => !comesAgain(l.why));
  const filed = [...(images ? [] : read), ...named.filter((l) => l.path).map((l) => l.name)];
  // The record is of the current revision: an earlier one’s pictures leave it, and the turn’s own note of it, as they are.
  if (!at.live) {
    if (turn?.id) picturesRead(turn, it, { names: images ? read : [], filed, named: named.map((l) => l.name) });
    readNoted(rt, se.id, it, scopeOf(rt, se), { names: images ? read : [], filed, named: named.map((l) => ({ name: l.name, why: l.why })), shas: given });
  }
  if (gone.length)
    lines.push(
      `Couldn’t be read just now, as its file changed or went while this read ran: ${gone.join(', ')}. ${again} returns it if the review still ${at.live ? 'keeps' : 'shows'} it.`,
    );
  // What returns the ones left for room or unread after a read that named them: a read that names those, as a plain
  // one gives none its reader has.
  const due = left.filter((l) => comesAgain(l.why)).map((l) => l.name);
  const naming = at.live ? picturesAt(it.id, it.revision, due) : `read_message { id: "${it.id}", pictures: ${JSON.stringify(due)} }`;
  const more = at.named && due.length ? naming : again;
  lines.push(...leftLines(left, { per: 'a read', of: '', again: more, opener: openerFor(rt, se) }));
  lines.push(
    ...notFoundLines(
      { itemId: it.id, revision: it.revision, past: Boolean(at.live) },
      filed.map((name) => ({ name })),
    ),
  );
  return note(lines, parts.length ? { images: parts } : {});
}

/** What its author’s read says of its own review’s pictures, none of which it gives. @param {number} revision @param {string[]} names */
const ownLine = (revision, names) =>
  `[Postbox] This is your own review, so this read gives none of the pictures of revision ${revision}: they’re the files you showed: ${names.join(', ')}.`;

/**
 * What a read says of the pictures its reader has at this revision, which it doesn’t give again, and how to get one
 * again (read_message’s pictures). @param {any} it @param {string[]} names
 */
const hadLine = (it, names) =>
  `[Postbox] Postbox gave you these pictures of revision ${it.revision ?? 1} already, or named them with why they can’t come, so this read doesn’t give them again: ${names.join(', ')}. If you no longer have one, ${picturesAgain(it.id, names)} gives it again.`;

/**
 * Which of a review’s pictures a read gives, or the line it answers with instead. A read that names pictures
 * (read_message’s pictures, #2581) gives those, whatever its reader had, as the way to look at one again; one
 * it names that the review hasn’t is refused. Else an author gets none of its own review’s (it showed those files),
 * and a reader those it hasn’t had (unhad). @param {any} rt @param {any} se @param {any} it @param {any[]} all
 * @param {string[] | undefined} pictures @returns {{ list: any[], had: string[] } | { line: string }}
 */
function picked(rt, se, it, all, pictures) {
  if (pictures) {
    const unknown = pictures.filter((n) => !all.some((p) => p.name === n));
    if (unknown.length) return { line: unknownLine(it, unknown, all) };
    return { list: all.filter((p) => pictures.includes(p.name)), had: [] };
  }
  // Its author showed these files, so it never needs them back (designs/architecture/review-pictures.md, “Reads”).
  if (it.sessionId === se.id)
    return {
      line: ownLine(
        it.revision,
        all.map((p) => p.name),
      ),
    };
  return unhad(rt, se, it, all);
}

/** What a read that names pictures the review hasn’t says. @param {any} it @param {string[]} unknown @param {any[]} all */
const unknownLine = (it, unknown, all) =>
  `[Postbox] Revision ${it.revision ?? 1} of this review has no picture named ${unknown.map((n) => `“${n}”`).join(', ')}, so this read gives none. Its pictures are: ${all.map((p) => p.name).join(', ')}.`;

/**
 * Which of a review’s pictures a read gives (list), and which its reader has at this revision (had: gotOf), which it
 * only names. One that only ever goes by its path, past what a model takes, is in list: its path sends no bytes.
 * @param {any} rt @param {any} se @param {any} it @param {any[]} all
 */
function unhad(rt, se, it, all) {
  const got = gotOf(rt, se, it) ?? new Set();
  const list = all.filter((p) => !got.has(p.name) || !carriable(p));
  return { list, had: all.filter((p) => !list.includes(p)).map((p) => p.name) };
}

/**
 * The read’s answer with a note after its text, and what else it carries; one whose read wrote an ask says so (saves),
 * so its answer waits for the ask to be on disk before it promises a turn (tool-gate.mjs, unsaved).
 * @param {any} r @param {{ saves: boolean }} asked
 */
const answerWith =
  (r, asked) =>
  (/** @type {string} */ note, /** @type {any} */ extra = {}) => ({ ...r, message: `${r.message}\n\n${note}`, ...extra, ...(asked.saves && { saves: true }) });

/**
 * What a read says when its review changed since it read the text: none of its pictures came, and the read that has
 * them. '' while it’s the same revision. @param {any} rt @param {string} th @param {any} it @param {string} again
 */
function movedNote(rt, th, it, again) {
  const now = rt.store.item(th, it.id)?.revision ?? 1;
  if (now === (it.revision ?? 1)) return '';
  return `[Postbox] The review changed to revision ${now} while this read ran, so none of its pictures came with it. ${again} reads the new revision with its pictures.`;
}

/** What a read whose turn was stopped while it ran says. @param {string} again */
const stoppedNote = (again) => `[Postbox] This turn was stopped, so this read gives none of the pictures. ${again} in a later turn returns them.`;

/** Why a read can’t let an agent that opens files open a review’s. */
const CLOSED = 'your turn may open only the files Postbox let it read as it started, and this review’s weren’t among them';

/**
 * Each picture as it’s checked now: its bytes where they go as images (verifiedBytes), else its file (verifiedFile),
 * which reads them only if it changed since it was checked. One gone or changed since it was fitted is named, not the
 * whole read lost. @param {Picture[]} list @param {boolean} images  whether its bytes go as images
 */
async function checked(list, images) {
  /** @type {Picture[]} */
  const given = [];
  /** @type {string[]} */
  const gone = [];
  /** @type {{ name: string, mimeType: string, data: string }[]} */
  const parts = [];
  for (const p of list) {
    const bytes = images ? await verifiedBytes(p.path, p).catch(() => null) : await verifiedFile(p.path, p).catch(() => false);
    if (!bytes) gone.push(p.name);
    else {
      given.push(p);
      if (bytes instanceof Buffer) parts.push({ name: p.name, mimeType: p.type, data: bytes.toString('base64') });
    }
  }
  return { given, gone, parts };
}

/** Why a read on a host carries no picture to this agent. @param {any} caps */
const hostWhy = (caps) =>
  caps?.images === true
    ? 'Postbox on this agent’s host didn’t say it carries pictures in a tool’s answer for this call, as one from before that can’t'
    : 'this agent’s backend sees no picture in a tool’s answer, and a read on a host gives no file';

/**
 * What a read with no route for its review’s pictures says, having asked for them (askPictures): they come with the
 * agent’s next turn. @param {any} rt @param {any} se @param {any} turn
 * @param {ReadAt} at @param {string} why
 */
async function askedNote(rt, se, turn, at, why) {
  return [`[Postbox] This read can’t carry the pictures of revision ${at.it.revision ?? 1} here: ${why}.`, ...(await askedLines(rt, se, turn, at))].join('\n');
}

/**
 * Asks for these of the review’s pictures, none of which its reader has at this revision (readPictures), for the
 * agent’s next turn, never for its author, and says which come and which can’t. One this turn carried but its
 * transport found gone (deliveredOf) didn’t come with it, as settlement counts it, and is asked for.
 * @param {any} rt @param {any} se @param {any} turn
 * @param {ReadAt} at @param {string[]} [only]  live: the review as it is, for an earlier revision’s
 */
async function askedLines(rt, se, turn, at, only) {
  const { th, it, list, asked, checks, live } = at;
  const revision = it.revision ?? 1;
  const names = only ?? list.map((p) => p.name);
  // Its author gave the review these files, so no turn of its own is started for them.
  if (it.sessionId === se.id) return [`This is your own review, so Postbox asks for none of its pictures: ${names.join(', ')}.`];
  if (live) return earlierAsked(rt, se, turn, at, names);
  const r = recordOf(sessionOf(rt, se), it.id);
  const mine = r && r.revision === revision ? (r.held ?? []).filter((h) => turn?.id && h.turn === turn.id) : [];
  const delivered = mine.flatMap((h) => deliveredOf(h, it.id, missingOf(turn)));
  // Those no turn carries are named as a turn names them: past what a model takes, of another kind, or unreadable.
  const rest = list.filter((p) => names.includes(p.name));
  const { left } = await fitWithin(rt.store, th, it, rest, { count: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER }, { checks });
  const never = left.filter((l) => !comesAgain(l.why));
  const coming = rest.map((p) => p.name).filter((n) => !never.some((l) => l.name === n));
  const sentGone = mine.flatMap((h) => h.carried).filter((n) => names.includes(n) && !delivered.includes(n));
  const lines = [];
  if (sentGone.length)
    lines.push(`This turn was to carry these, but their files went as its message was sent, so they didn’t come with it: ${sentGone.join(', ')}.`);
  const moved = () => movedNote(rt, th, it, `read_message { id: "${it.id}" } again`);
  if (coming.length) lines.push(askPictures(rt, se, turn, it, coming, asked, { scope: scopeOf(rt, se), moved }));
  lines.push(...leftLines(never, { per: 'a read', of: '', again: '', opener: openerFor(rt, se) }));
  return lines;
}

/**
 * askedLines for an earlier revision’s pictures, asked for apart from the record’s own ask (askPast). One no turn can
 * give is named, not asked for, so no turn starts for nothing: on a host, one no message carries, which has no file
 * there; anywhere, one with no size recorded. Here the turn that carries the rest gives such a picture’s file.
 * @param {any} rt @param {any} se @param {any} turn @param {ReadAt} at @param {string[]} names
 */
async function earlierAsked(rt, se, turn, { th, it, list, asked, checks, live }, names) {
  const rest = list.filter((p) => names.includes(p.name));
  const { left } = await fitWithin(rt.store, th, it, rest, { count: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER }, { checks });
  const never = left.filter((l) => (turn?.remote ? !comesAgain(l.why) : l.why === 'undecodable'));
  const coming = names.filter((n) => !never.some((l) => l.name === n));
  return [
    ...(coming.length ? [askPast(rt, se, turn, { live, revision: it.revision }, coming, asked)] : []),
    ...leftLines(never, { per: 'a read', of: '', again: '', opener: openerFor(rt, se) }),
  ];
}

/** What it says of the pictures it gave: those that follow, or the files to open. @param {number} revision @param {Picture[]} given @param {boolean} images @param {string} opener */
function givenLines(revision, given, images, opener) {
  const rev = `revision ${revision}`;
  if (!given.length) return [`[Postbox] None of the pictures of ${rev} came with this read.`];
  if (images)
    return [
      picturesFollowLine(
        revision,
        given.map((p) => p.name),
      ),
    ];
  return [`[Postbox] The pictures of ${rev}, to open with ${opener} before you judge them:`, ...given.map((p) => `- ${p.name}: ${p.path}`)];
}
