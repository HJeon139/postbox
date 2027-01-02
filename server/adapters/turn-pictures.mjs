// The pictures of the reviews a turn’s agent is asked to review, as each backend gets them with the message (#2581,
// server/review-pictures.mjs gives message.pictures). Every backend’s message names each one. Claude Code gets each as
// an image part of its stream-json message, with no file; the others get where its file is, and Codex a localImage
// input too (#2305). Kiro and Antigravity read the files, which the turn lets them read (ctx.readFiles). On a host
// each file is its copy there (remote-turn.mjs).

import { sizeText } from '../../shared/events.mjs';
import { REVIEW_IMAGES, REVIEW_PICTURES } from '../../shared/limits.mjs';
import { verifiedSync } from '../review-picture-files.mjs';
import { formatQueuedMessages } from './queued-messages.mjs';
import { FILE_TOOL } from './tool-pictures.mjs';

/** @typedef {import('../review-picture-files.mjs').Picture} Picture */

/** What a picture is of. @param {Picture} p */
const ofWhat = (p) => `${p.name}, of @${p.handle}’s review “${p.blockId}” (${p.itemId}), revision ${p.revision}`;

/** What returns a picture to an agent whose read can’t: its next turn’s message. */
const NEXT_TURN = 'Your next turn’s message';

/** The most a picture may be on a side, as the notes give it. */
const sideText = `${REVIEW_PICTURES.side.toLocaleString('en-US')} px`;

/**
 * What a turn or a read says of the pictures it left out, by why (review-picture-files.mjs, Why): what returns one
 * left for room or unread (`again`), the path to open for one too large or of another kind, or that it has no route
 * (on a host), and to ask its author for one that can’t be decoded.
 * @param {{ name: string, why: import('../review-picture-files.mjs').Why, path?: string }[]} left @param {{ per: string, of: string, again: string, opener?: string }} o
 *   per: “a turn” or “a read”; of: what names the review, or ''; again: what returns the rest, such as the read_message call;
 *   opener: what opens a picture’s file (tool-pictures.mjs, pictureOpener). Not an SVG’s, whose text any file tool reads
 * @returns {string[]}
 */
export function leftLines(left, { per, of, again, opener = FILE_TOOL }) {
  const of_ = (/** @type {string} */ why) => left.filter((l) => l.why === why);
  const names = (/** @type {string} */ why) =>
    of_(why)
      .map((l) => l.name)
      .join(', ');
  /** The ones of this why: those with a path to open, each with it, and those with none, said to have no route here. */
  const route = (/** @type {string} */ why, /** @type {string} */ past, by = opener) => {
    const opened = of_(why).filter((l) => l.path);
    const none = of_(why).filter((l) => !l.path);
    return [
      ...(opened.length
        ? [`${past}: open each${of ? ` of these,${of},` : ''} with ${by} before you judge it:`, ...opened.map((l) => `- ${l.name}: ${l.path}`)]
        : []),
      ...(none.length
        ? [
            `${past}: ${none.map((l) => l.name).join(', ')}${of}. Postbox has no route that gives an agent here a file of it, so ask its author for a smaller one, in PNG, JPEG, GIF or WebP.`,
          ]
        : []),
    ];
  };
  const room = names('room');
  const unread = names('unread');
  const undecodable = names('undecodable');
  return [
    ...(room
      ? [
          `Not ${per === 'a turn' ? 'attached' : 'here'}, past ${REVIEW_PICTURES.count} pictures or ${sizeText(REVIEW_PICTURES.bytes)} ${per}: ${room}${of}. ${again} returns them, the ones you haven’t had first.`,
        ]
      : []),
    ...route('whole', `Not ${per === 'a turn' ? 'attached' : 'here'}, larger than ${sizeText(REVIEW_PICTURES.bytes)}, more than any turn or read carries`),
    ...route('large', `Not sent, past what a model takes of one picture (${sideText} on a side, or ${REVIEW_PICTURES.base64Bytes / 1e6} MB as base64)`),
    ...route('kind', 'Not sent, as models take only PNG, JPEG, GIF and WebP', FILE_TOOL),
    ...(unread
      ? [
          `Couldn’t be read just now: ${unread}${of}. ${again === NEXT_TURN ? `${NEXT_TURN} carries it, whatever starts it.` : `${again} returns it, or your next turn’s message carries it.`}`,
        ]
      : []),
    ...(undecodable ? [`Couldn’t be read as a picture: ${undecodable}${of}. Ask its author for it in another format.`] : []),
  ];
}

/**
 * What the message says of its pictures, review by review, in the order its turn fitted them (a read’s ask first), from
 * the batch as it went: what came, which its transport found gone as it sent them (missing), and what it left out and
 * why. A review with none of these has no line, and '' for a message with no picture line at all. One a read asked for
 * says so, which leads the message (picturesLead). @param {any} message @param {(a: any) => string | null} pathOf  where the agent reads each
 */
export function picturesNote(message, pathOf) {
  const pics = message?.pictures;
  // Claude’s parts are made first (once a batch), so what they left out is known before any line names it.
  pictureParts(message);
  /** What returns these pictures of a review: a read, of that earlier revision for one a read asked for, or the next turn. */
  const again = (/** @type {any} */ t, /** @type {string[]} */ names) => {
    if (pics?.readable === false) return NEXT_TURN;
    return t.past ? picturesAt(t.itemId, t.revision, names) : `read_message { id: "${t.itemId}" }`;
  };
  const due = (/** @type {any[]} */ left) => left.filter((l) => l.why === 'room' || l.why === 'unread').map((l) => l.name);
  // What a read asked for of an earlier revision (a Taken marked past) has lines of its own, apart from its review’s
  // current pictures: a picture is told by its revision, and one left out by its mark.
  const pasts = /** @type {any[]} */ (pics?.taken ?? []).filter((t) => t.past);
  const isPast = (/** @type {Picture} */ p) => pasts.some((t) => t.itemId === p.itemId && t.revision === p.revision);
  return /** @type {any[]} */ (pics?.taken ?? [])
    .flatMap((t) => {
      const given = /** @type {Picture[]} */ (pics.given ?? []).filter((p) => p.itemId === t.itemId && isPast(p) === Boolean(t.past));
      const came = given.filter((p) => !wentMissing(pics, p));
      const lost = given.filter((p) => wentMissing(pics, p)).map((p) => p.name);
      const left = /** @type {any[]} */ (pics.left ?? []).filter((l) => l.itemId === t.itemId && Boolean(l.past) === Boolean(t.past));
      const earlier = [...earlierLines(t), ...unkeptLines(t)];
      if (!given.length && !left.length) return [...earlier, ...beforeLines(t, t.earlier ?? [])];
      return [
        headOf(t, came, pics.as),
        ...came.map((p) => {
          // One sent as a part gets no file, so its line names no path (designs/architecture/review-pictures.md, “Turns”).
          const where = pics.as === 'parts' ? null : pathOf(p);
          return `- ${ofWhat(p)}${where ? `: ${where}` : ''}`;
        }),
        ...(lost.length
          ? [
              `Not sent, as its file went as this message was made: ${lost.join(', ')} of ${t.itemId}. ${again(t, lost)} returns it if the review still ${t.past ? 'keeps' : 'shows'} it.`,
            ]
          : []),
        ...leftLines(left, { per: 'a turn', of: ` of ${t.itemId}`, again: again(t, due(left)), opener: pics.opener }),
        ...notFoundLines(t, [...(pics.as === 'files' ? came : []), ...left.filter((l) => l.path)], pics.readable !== false),
        ...earlier,
        ...beforeLines(t, [...came, ...left, ...(t.earlier ?? [])]),
      ];
    })
    .join('\n');
}

/** Why a file of an earlier revision can’t be had: a review keeps only the newest it replaced (REVIEW_IMAGES.reviewPastFiles). */
export const UNKEPT = `a review keeps only the ${REVIEW_IMAGES.reviewPastFiles} files it replaced last`;

/**
 * What a reader does about files of an earlier revision the review no longer keeps: its author shows them again, so
 * anyone else asks its author. @param {string[]} names @param {{ own?: boolean }} [o]  own: the reader is the review’s author
 */
export const showAgain = (names, { own = false } = {}) => {
  const them = names.length > 1 ? 'them' : 'it';
  return `${own ? 'show' : 'ask its author to show'} ${them} again if you need ${them}.`;
};

/** The read that gives these pictures as an earlier revision of a review showed them. @param {string} id @param {number} revision @param {string[]} names */
export const picturesAt = (id, revision, names) => `read_message { id: "${id}", version: ${revision}, pictures: ${JSON.stringify(names)} }`;

/**
 * What follows the paths a turn or a read gives, for an agent that types one again to open it (review-pictures.md, “A
 * path an agent can copy”): none where it gives no path. @param {{ itemId: string, revision: number, past?: boolean }} t
 * @param {{ name: string }[]} filed  the pictures it gives by path @param {boolean} [readable]  whether a read gives its agent the paths again
 */
export function notFoundLines(t, filed, readable = true) {
  const names = filed.map((p) => p.name);
  const naming = t.past ? picturesAt(t.itemId, t.revision, names) : `read_message { id: "${t.itemId}", pictures: ${JSON.stringify(names)} }`;
  const back = readable ? `${naming} gives the paths again` : 'check it against the one above and try again';
  return names.length ? [`Give each path exactly as it’s written. If one isn’t found, ${back}.`] : [];
}

/** A sentence with its first letter a capital. @param {string} s */
const capital = (s) => `${s[0].toUpperCase()}${s.slice(1)}`;

/** What a turn says of the pictures of an earlier revision a read asked for that the review no longer keeps. @param {{ itemId: string, revision: number, lost?: string[] }} t */
const unkeptLines = (t) =>
  t.lost?.length
    ? [
        `[Postbox] No longer kept, as ${UNKEPT}: ${t.lost.join(', ')} of revision ${t.revision} of review ${t.itemId}, which your read_message asked for. ${capital(showAgain(t.lost))}`,
      ]
    : [];

/**
 * How to look at a picture as an earlier revision showed it, said once for a review past its first revision whose
 * turn gives or names a picture, changed or unchanged (#2731): the read that lists what the revision before showed,
 * as this turn can’t tell which of its pictures that one had. @param {{ itemId: string, revision: number, past?: boolean }} t @param {unknown[]} told
 */
const beforeLines = (t, told) =>
  !t.past && t.revision > 1 && told.length
    ? [
        `To see a picture as an earlier revision showed it: read_message { id: "${t.itemId}", version: ${t.revision - 1} } lists that revision’s, and with pictures gives one.`,
      ]
    : [];

/** The read that gives these pictures of a review again (read_message’s pictures). @param {string} id @param {string[]} names */
export const picturesAgain = (id, names) => `read_message { id: "${id}", pictures: ${JSON.stringify(names.slice(0, 1))} }`;

/**
 * What a turn says of the pictures of a review unchanged since its agent was given them at an earlier revision, which
 * it doesn’t send again (the owner’s changed-only rule, review-picture-earlier.mjs). @param {{ itemId: string, earlier?: { name: string, revision: number }[] }} t
 */
function earlierLines(t) {
  const earlier = t.earlier ?? [];
  if (!earlier.length) return [];
  const names = earlier.map((e) => e.name);
  const list = earlier.map((e) => `${e.name} (given at revision ${e.revision})`).join(', ');
  return [
    `[Postbox] Unchanged since you were given them, so not sent again: ${list} of review ${t.itemId}. If you no longer have one, ${picturesAgain(t.itemId, names)} gives it again.`,
  ];
}

/**
 * What a review’s line in the message says came of it. @param {{ itemId: string, revision: number, asked?: boolean }} t @param {Picture[]} came
 * @param {'parts' | 'paths' | 'files'} as
 */
function headOf(t, came, as) {
  const what = t.asked
    ? `the pictures of revision ${t.revision} of review ${t.itemId} that your read_message asked for`
    : `the pictures of revision ${t.revision} of review ${t.itemId}, which you’re asked to review`;
  if (!came.length) return `[Postbox] None of ${what} came with this message.`;
  const names = came.map((p) => p.name).join(', ');
  const What = capital(what);
  if (as === 'files')
    return `[Postbox] ${What} come with this message: ${names}. Postbox can’t show them to you with it, so open each with your file tool before you judge it:`;
  return `[Postbox] ${What} come with this message: ${names}. Each follows its name after the text; judge each by what it shows:`;
}

/**
 * The parts of a message with its picture lines (picturesNote): ahead of them when a read asked for one of its
 * reviews, so the turn that ask started says so first, else after them, then the rest. @param {any} message
 * @param {(a: any) => string | null} pathOf @param {string[]} parts @param {string[]} [rest]
 */
export function withPictureLines(message, pathOf, parts, rest = []) {
  const note = picturesNote(message, pathOf);
  const lead = (message?.pictures?.taken ?? []).some((/** @type {any} */ t) => t.asked);
  return [lead ? note : '', ...parts, lead ? '' : note, ...rest].filter(Boolean).join('\n\n');
}

/**
 * The message’s own body beside its picture lines: a follow-up entry of a read’s ask (askedFor) shows its own text
 * only when they say nothing of its review (picturesNote has a line for each review it gave or named). @param {any} message
 * @param {(m: any) => string} one  a message’s body @param {(list: any[]) => string} many  the body of those batched in it
 */
export function unspokenBody(message, one, many) {
  const pics = message?.pictures;
  const spoken = new Set([...(pics?.given ?? []), ...(pics?.left ?? [])].map((/** @type {any} */ p) => p.itemId));
  const shows = (/** @type {any} */ m) => !(m?.askedFor && spoken.has(m.askedFor));
  const queued = (message?.messages ?? []).filter(shows);
  if (message?.messages?.length) return queued.length ? many(queued) : '';
  return shows(message) ? one(message) : '';
}

/**
 * A message’s body: what it said (unspokenBody), then Postbox’s notices that rode it (delivery.mjs), with its picture
 * lines. @param {any} message @param {(a: any) => string | null} pathOf @param {(m: any) => string} one  a message’s body
 * @param {(m: any, pathOf: (a: any) => string | null) => string} formatMessage  what a batched message is formatted with
 */
export const bodyWithPictures = (message, pathOf, one, formatMessage) =>
  withPictureLines(message, pathOf, [unspokenBody(message, one, (list) => formatQueuedMessages(list, pathOf, formatMessage)), ...(message.notices ?? [])]);

/** Whether the message carries its pictures’ bytes as parts of it, Claude Code’s way. @param {any} message */
export const showsPictures = (message) => Boolean(message?.pictures?.as === 'parts' && message.pictures.given?.length);

/**
 * The message’s pictures as Claude’s content parts, each after its name, read and checked now (verifiedSync). One gone
 * or changed since it was fitted has no part and is noted missing, so the text says so and the next turn carries it.
 * Made once a batch (SERIALIZED), before any prompt is written, here or on a host. @param {any} message
 * @returns {any[]}
 */
export function pictureParts(message) {
  if (!showsPictures(message)) return [];
  const made = SERIALIZED.get(message.pictures);
  if (made) return made;
  const parts = serialized(message.pictures);
  SERIALIZED.set(message.pictures, parts);
  return parts;
}

/** The parts each batch was made as, kept beside it in memory, never on the message. @type {WeakMap<object, any[]>} */
const SERIALIZED = new WeakMap();

/** A batch’s pictures as parts, read now. @param {any} pictures @returns {any[]} */
function serialized(pictures) {
  return /** @type {Picture[]} */ (pictures.given ?? []).flatMap((p) => {
    const bytes = verifiedSync(p.path, p);
    if (bytes)
      return [
        { type: 'text', text: `Picture ${ofWhat(p)}:` },
        { type: 'image', source: { type: 'base64', media_type: p.type, data: bytes.toString('base64') } },
      ];
    missed(pictures, p);
    return [];
  });
}

/**
 * The turn’s pathOf with each picture’s path resolved once, at the handoff (designs/architecture/review-pictures.md, “Turns”): attachmentPath reads the
 * review’s current files, so a review changed before the adapter’s call would lose one its text says came. One with
 * no path then is noted missing. Claude’s parts need none; a host turn’s files are read once, in carryAttachments.
 * @param {any} message @param {(a: any) => string | null} pathOf @returns {(a: any) => string | null}
 */
export function pathsAtHandoff(message, pathOf) {
  const pics = message?.pictures;
  if (!pics || pics.as === 'parts') return pathOf;
  /** @type {Map<any, string>} */
  const at = new Map();
  for (const p of pics.given ?? []) {
    const path = pathOf(p);
    if (path) at.set(p, path);
    else missed(pics, p);
  }
  return (a) => at.get(a) ?? pathOf(a);
}

/** Notes on a message’s pictures one its turn couldn’t send (review-pictures.mjs reads them). @param {any} pictures @param {{ itemId: string, name: string, revision?: number }} p */
export function missed(pictures, { itemId, name, revision }) {
  const same = (/** @type {any} */ m) => m.itemId === itemId && m.name === name && m.revision === revision;
  pictures.missing = [...(pictures.missing ?? []).filter((m) => !same(m)), { itemId, name, revision }];
}

/**
 * Whether a batch noted this picture missing (missed): by its review, its name and its revision, as a turn may carry a
 * picture of the current revision beside one of the same name as an earlier revision showed it. A note with no
 * revision is of any. @param {any} pictures @param {{ itemId: string, name: string, revision?: number }} p
 */
export const wentMissing = (pictures, p) =>
  (pictures?.missing ?? []).some(
    (/** @type {any} */ m) => m.itemId === p.itemId && m.name === p.name && (m.revision === undefined || m.revision === p.revision),
  );

/**
 * The message’s pictures as Codex’s localImage inputs, at the paths it reads them by: none for one its text says
 * didn’t come (missing). @param {any} message @param {(a: any) => string | null} pathOf
 */
export const pictureInputs = (message, pathOf) => {
  const pics = message?.pictures;
  return /** @type {Picture[]} */ (pics?.as === 'paths' ? (pics.given ?? []) : []).flatMap((p) => {
    const path = wentMissing(pics, p) ? null : pathOf(p);
    if (!path) missed(pics, p);
    return path ? [{ type: 'localImage', path }] : [];
  });
};
