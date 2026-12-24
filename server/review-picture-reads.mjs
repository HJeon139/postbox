// read_message on a review (#2581, server/review-pictures.mjs, whose header is the design): the pictures of the revision
// it read, as images to a backend that sees them in a tool’s result, here or on a host whose daemon and shim carry
// them, and by path to the others here. Where a read has no route for them, it asks for them (pictureAsks), and the
// agent’s next turn, which the ask starts, carries them. What a read returned is kept on its turn in memory
// (picturesRead), apart from what the turn carried, and never settles: Postbox can’t see a tool’s answer reach the agent.

import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { picturesFollowLine } from '../shared/remote-protocol-parts.mjs';

import { leftLines } from './adapters/turn-pictures.mjs';
import { READ_ITEM } from './read-message.mjs';
import { askPictures, turnLives } from './review-picture-asks.mjs';
import { fitWithin, mayOpen, picturesOf, verifiedBytes } from './review-picture-files.mjs';
import { deliveredOf, missingOf, recordOf } from './review-picture-record.mjs';
import { gotOf, picturesRead, scopeOf, sessionOf } from './review-pictures.mjs';

/** @typedef {import('./review-picture-files.mjs').Picture} Picture */

/**
 * read_message’s answer with the pictures of the review it read: the ones its reader hasn’t had first, as images to a
 * backend that sees them in a tool’s result and by path to the others, within REVIEW_PICTURES, and the rest named. The
 * review is the one the answer read (read-message.mjs, READ_ITEM), so its text and its pictures are of one revision.
 * @param {any} rt @param {any} se @param {any} turn @param {{ id?: unknown, from?: unknown, cursor?: unknown, version?: unknown }} args @param {any} answer  readMessage’s
 * @param {{ hostImages?: boolean }} [o]  hostImages: the call came from a host whose daemon and shim carry a tool’s images
 */
export function withReviewPictures(rt, se, turn, args, answer, o = {}) {
  // A review with a journal (a comment or a verdict on it) is read from it, so its answer comes later (read-message.mjs).
  if (answer instanceof Promise) return answer.then((a) => withReviewPictures(rt, se, turn, args, a, o));
  // A later page of a long read, or an older version, carries none: the first read gives them.
  if (!answer?.ok || args?.from || args?.cursor || args?.version) return answer;
  const at = answer[READ_ITEM];
  const list = at ? picturesOf(rt.assets, at.threadId, at.item) : [];
  // Any other read answers as it did, at once.
  return list.length ? readPictures(rt, se, turn, at, list, answer, o) : answer;
}

/**
 * The answer with the review’s pictures. A review updated while the read ran gives none, rather than pictures of
 * another revision than its text: the agent reads it again. A picture whose file went while it was read is named, with
 * the read that returns it, and the rest still come. @param {any} rt @param {any} se @param {any} turn
 * @param {{ threadId: string, item: any }} at @param {any[]} list @param {any} r @param {{ hostImages?: boolean }} o
 */
async function readPictures(rt, se, turn, { threadId: th, item }, list, r, o) {
  // The review as this read read it, its revision with it, whatever an update does to it meanwhile.
  const it = { ...item, revision: item.revision ?? 1 };
  const again = `read_message { id: "${it.id}" } again`;
  const moved = () => movedNote(rt, th, it, again);
  const asked = { saves: false };
  const with_ = answerWith(r, asked);
  if (moved()) return with_(moved());
  const caps = rt.adapters.get(rt.personas.forSession(se)?.backend)?.capabilities;
  const remote = Boolean(turn?.remote);
  const images = caps?.images === true && (!remote || o.hostImages === true);
  const at = { th, it, list, asked };
  // On a host, a read gives no file: only images in its answer, where the agent’s backend sees them and Postbox there
  // carries them; else its next turn does.
  if (remote && !images) return with_(await askedNote(rt, se, turn, at, hostWhy(caps)));
  const got = gotOf(rt, se, it) ?? new Set();
  const ordered = [...list.filter((p) => !got.has(p.name)), ...list.filter((p) => got.has(p.name))];
  const fitted = await fitWithin(rt.store, th, it, ordered, { count: REVIEW_PICTURES.count, bytes: REVIEW_PICTURES.bytes }, { files: !remote });
  if (moved()) return with_(moved());
  // A backend that opens a picture with its file tool (Kiro, Antigravity) may read only what its turn was let read at its
  // start (grantsOf, withTurnPictures): the pictures of the reviews that ask it, or that a read asked for. Another
  // review’s it can’t open in this turn, so they’re asked for, and its next turn lets it.
  const opens = !images && caps?.promptImages !== 'paths';
  const may = (/** @type {{ path?: string, copy?: any }} */ at) => !opens || mayOpen(turn, at);
  const later = [...fitted.given.filter((p) => !may(p)), ...fitted.left.filter((l) => l.path && !may(l))];
  if (later.length && !fitted.given.some((p) => may(p)) && !fitted.left.some((l) => l.path && may(l))) return with_(await askedNote(rt, se, turn, at, CLOSED));
  const { given, gone, parts } = await checked(fitted.given.filter(may), images);
  const left = fitted.left.filter((l) => !l.path || may(l));
  const lines = [
    ...givenLines(it.revision, given, images),
    ...(later.length
      ? await askedLines(
          rt,
          se,
          turn,
          at,
          later.map((l) => l.name),
        )
      : []),
  ];
  // After the read’s last wait: a turn stopped, or ended, while it checked the files, or a review that moved on, gets
  // none of them, and keeps nothing of them.
  const late = moved() || (turnLives(rt, se, turn) ? '' : stoppedNote(again));
  if (late) return with_(late);
  if (turn?.id) picturesRead(turn, it, [...given.map((p) => p.name), ...left.filter((l) => l.why !== 'room').map((l) => l.name)]);
  if (gone.length)
    lines.push(
      `Couldn’t be read just now, as its file changed or went while this read ran: ${gone.join(', ')}. ${again} returns it if the review still shows it.`,
    );
  lines.push(...leftLines(left, { per: 'a read', of: '', again }));
  return with_(lines.join('\n'), parts.length ? { images: parts } : {});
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
 * What a read says when its review changed since it read the text
: none of its pictures came, and the read that has them.
 * '' while it’s the same revision. @param {any} rt @param {string} th @param {any} it @param {string} again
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
 * Each picture’s bytes as they’re checked now (verifiedBytes): one gone or changed since it was fitted is named, not
 * the whole read lost. @param {Picture[]} list @param {boolean} images  whether its bytes go as images
 */
async function checked(list, images) {
  /** @type {Picture[]} */
  const given = [];
  /** @type {string[]} */
  const gone = [];
  /** @type {{ name: string, mimeType: string, data: string }[]} */
  const parts = [];
  for (const p of list) {
    const bytes = await verifiedBytes(p.path, p).catch(() => null);
    if (!bytes) gone.push(p.name);
    else {
      given.push(p);
      if (images) parts.push({ name: p.name, mimeType: p.type, data: bytes.toString('base64') });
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
 * agent’s next turn, or came with this one. @param {any} rt @param {any} se @param {any} turn
 * @param {{ th: string, it: any, list: any[], asked: { saves: boolean } }} at @param {string} why
 */
async function askedNote(rt, se, turn, at, why) {
  return [`[Postbox] This read can’t carry the pictures of revision ${at.it.revision ?? 1} here: ${why}.`, ...(await askedLines(rt, se, turn, at))].join('\n');
}

/**
 * Asks for the review’s pictures for the agent’s next turn, unless this turn delivered them or the agent has them at
 * this revision already (gotOf), and never for its author, and says which come and which can’t. Only a picture the
 * turn delivered came with it, as settlement counts it (deliveredOf: what it carried, less what its transport found
 * gone); one the turn only named is named again here, with the reason the turn gave.
 * @param {any} rt @param {any} se @param {any} turn
 * @param {{ th: string, it: any, list: any[], asked: { saves: boolean } }} at @param {string[]} [only]
 */
async function askedLines(rt, se, turn, { th, it, list, asked }, only) {
  const revision = it.revision ?? 1;
  const names = only ?? list.map((p) => p.name);
  // Its author gave the review these files, so no turn of its own is started for them.
  if (it.sessionId === se.id) return [`This is your own review, so Postbox asks for none of its pictures: ${names.join(', ')}.`];
  const r = recordOf(sessionOf(rt, se), it.id);
  const mine = r && r.revision === revision ? (r.held ?? []).filter((h) => turn?.id && h.turn === turn.id) : [];
  const delivered = mine.flatMap((h) => deliveredOf(h, it.id, missingOf(turn)));
  const came = names.filter((n) => delivered.includes(n));
  const omitted = mine
    .flatMap((h) => h.omitted ?? [])
    .filter((l, i, all) => names.includes(l.name) && !came.includes(l.name) && all.findIndex((x) => x.name === l.name) === i);
  const named = omitted.map((l) => /** @type {any} */ ({ name: l.name, itemId: it.id, blockId: it.block.id, why: l.why }));
  // What reached the agent at this revision, by an earlier turn or a read in this one (gotOf), isn’t asked for again.
  const got = gotOf(rt, se, it) ?? new Set();
  const had = names.filter((n) => got.has(n) && !came.includes(n) && !named.some((l) => l.name === n));
  // Those no turn carries are named as a turn names them: past what a model takes, of another kind, or unreadable.
  const rest = list.filter((p) => names.includes(p.name) && !came.includes(p.name) && !had.includes(p.name) && !named.some((l) => l.name === p.name));
  const { left } = await fitWithin(rt.store, th, it, rest, { count: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER });
  const never = [...named, ...left.filter((l) => l.why !== 'room')];
  const coming = rest.map((p) => p.name).filter((n) => !never.some((l) => l.name === n));
  const sentGone = mine.flatMap((h) => h.carried).filter((n) => names.includes(n) && !delivered.includes(n));
  const lines = [];
  if (came.length) lines.push(`These came with this turn’s message, where it gave them: ${came.join(', ')}.`);
  if (had.length) lines.push(`These of revision ${revision} reached you already, so Postbox asks for none of them again: ${had.join(', ')}.`);
  if (sentGone.length)
    lines.push(`This turn was to carry these, but their files went as its message was sent, so they didn’t come with it: ${sentGone.join(', ')}.`);
  const moved = () => movedNote(rt, th, it, `read_message { id: "${it.id}" } again`);
  if (coming.length) lines.push(askPictures(rt, se, turn, it, coming, asked, { scope: scopeOf(rt, se), moved }));
  lines.push(...leftLines(never, { per: 'a read', of: '', again: '' }));
  return lines;
}

/** What it says of the pictures it gave: those that follow, or the files to open. @param {number} revision @param {Picture[]} given @param {boolean} images */
function givenLines(revision, given, images) {
  const rev = `revision ${revision}`;
  if (!given.length) return [`[Postbox] None of the pictures of ${rev} came with this read.`];
  if (images)
    return [
      picturesFollowLine(
        revision,
        given.map((p) => p.name),
      ),
    ];
  return [`[Postbox] The pictures of ${rev}, to open with your file tool before you judge them:`, ...given.map((p) => `- ${p.name}: ${p.path}`)];
}
