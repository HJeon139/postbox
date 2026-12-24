// The pictures of the reviews a turn’s agent is asked to review, as each backend gets them with the message (#2581,
// server/review-pictures.mjs gives message.pictures). Every backend’s message names each one and where its file is;
// Claude Code also gets each as an image part of its stream-json message, and Codex as a localImage input (#2305), so
// the model sees the pixels without a tool call. Kiro and Antigravity take no picture with the message: they read the
// files, which the turn lets them read (ctx.readFiles). On a host each file is its copy there (remote-turn.mjs).

import { sizeText } from '../../shared/events.mjs';
import { REVIEW_PICTURES } from '../../shared/limits.mjs';
import { verifiedSync } from '../review-picture-files.mjs';

/** @typedef {import('../review-picture-files.mjs').Picture} Picture */

/** What a picture is of. @param {Picture} p */
const ofWhat = (p) => `${p.name}, of @${p.handle}’s review “${p.blockId}” (${p.itemId}), revision ${p.revision}`;

/** The most a picture may be on a side, as the notes give it. */
const sideText = `${REVIEW_PICTURES.side.toLocaleString('en-US')} px`;

/**
 * What a turn or a read says of the pictures it left out, by why (review-picture-files.mjs, fitWithin): past what’s
 * left of the turn’s or the read’s limits, which `again` returns; larger than any turn or read carries, past what a
 * model takes, or of a kind it doesn’t, which the agent opens at its path where it has one, and where it has none
 * (on a host) is said plainly to have no route; a file that couldn’t be read just now, which `again` returns too; or
 * one that can’t be read as a picture.
 * @param {{ name: string, why: import('../review-picture-files.mjs').Why, path?: string }[]} left @param {{ per: string, of: string, again: string }} o
 *   per: “a turn” or “a read”; of: what names the review, or ''; again: what returns the rest, such as the read_message call
 * @returns {string[]}
 */
export function leftLines(left, { per, of, again }) {
  const of_ = (/** @type {string} */ why) => left.filter((l) => l.why === why);
  const names = (/** @type {string} */ why) =>
    of_(why)
      .map((l) => l.name)
      .join(', ');
  /** The ones of this why: those with a path to open, each with it, and those with none, said to have no route here. */
  const route = (/** @type {string} */ why, /** @type {string} */ past) => {
    const opened = of_(why).filter((l) => l.path);
    const none = of_(why).filter((l) => !l.path);
    return [
      ...(opened.length ? [`${past}: open each with your file tool before you judge it${of}:`, ...opened.map((l) => `- ${l.name}: ${l.path}`)] : []),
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
    ...route('kind', 'Not sent, as models take only PNG, JPEG, GIF and WebP'),
    ...(unread ? [`Couldn’t be read just now: ${unread}${of}. ${again} returns it, or your next turn’s message carries it.`] : []),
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
  const gone = new Set((pics?.missing ?? []).map((/** @type {any} */ m) => `${m.itemId}\n${m.name}`));
  const again = (/** @type {string} */ id) => (pics?.readable === false ? 'Your next turn’s message' : `read_message { id: "${id}" }`);
  return /** @type {any[]} */ (pics?.taken ?? [])
    .flatMap((t) => {
      const given = /** @type {Picture[]} */ (pics.given ?? []).filter((p) => p.itemId === t.itemId);
      const came = given.filter((p) => !gone.has(`${p.itemId}\n${p.name}`));
      const lost = given.filter((p) => gone.has(`${p.itemId}\n${p.name}`)).map((p) => p.name);
      const left = /** @type {any[]} */ (pics.left ?? []).filter((l) => l.itemId === t.itemId);
      const earlier = earlierLines(t);
      if (!given.length && !left.length) return earlier;
      return [
        headOf(t, came, pics.as),
        ...came.map((p) => {
          const where = pathOf(p);
          return `- ${ofWhat(p)}${where ? `: ${where}` : ''}`;
        }),
        ...(lost.length
          ? [
              `Not sent, as its file went as this message was made: ${lost.join(', ')} of ${t.itemId}. ${again(t.itemId)} returns it if the review still shows it.`,
            ]
          : []),
        ...leftLines(left, { per: 'a turn', of: ` of ${t.itemId}`, again: again(t.itemId) }),
        ...earlier,
      ];
    })
    .join('\n');
}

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
  const What = `${what[0].toUpperCase()}${what.slice(1)}`;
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

/** Whether the message carries its pictures’ bytes as parts of it, Claude Code’s way. @param {any} message */
export const showsPictures = (message) => Boolean(message?.pictures?.as === 'parts' && message.pictures.given?.length);

/**
 * The message’s pictures as Claude’s content parts, each after its name, read from this computer and checked against
 * the picture’s size and hash (verifiedSync). One gone or changed since it was fitted (removed with its review
 * meanwhile) has no part, and is noted on the message’s pictures as missing, so the message’s text says it didn’t come
 * (picturesNote), its turn doesn’t count it as had (review-pictures.mjs, picturesSettled) and the next turn carries it.
 * Made once a batch (SERIALIZED), before the prompt is written (turn-run.mjs), and on a host before its start, so what
 * they left out is on its record first, and each attempt of the turn sends those. @param {any} message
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
 * The turn’s pathOf with the path of each picture that goes by its path here (Codex’s localImage, the files Kiro and
 * Antigravity open) resolved once, at the handoff (#2581 round 13): attachmentPath reads the review’s current files,
 * so a review changed between the handoff and the adapter’s call would have no path for one its text then says came.
 * Each keeps the path it had, a copy its turn holds (grantTo); one with none already is noted as missing, so the text
 * says it didn’t come, no input names it, its turn doesn’t count it as had, and the next turn carries it. Claude’s
 * parts carry their bytes, and need none; a host turn’s files are read once, in carryAttachments.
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

/** Notes on a message’s pictures one its turn couldn’t send (review-pictures.mjs reads them). @param {any} pictures @param {{ itemId: string, name: string }} p */
export function missed(pictures, { itemId, name }) {
  pictures.missing = [...(pictures.missing ?? []).filter((m) => !(m.itemId === itemId && m.name === name)), { itemId, name }];
}

/**
 * The message’s pictures as Codex’s localImage inputs, at the paths it reads them by: none for one its text says
 * didn’t come (missing). @param {any} message @param {(a: any) => string | null} pathOf
 */
export const pictureInputs = (message, pathOf) => {
  const pics = message?.pictures;
  const gone = new Set((pics?.missing ?? []).map((/** @type {any} */ m) => `${m.itemId}\n${m.name}`));
  return /** @type {Picture[]} */ (pics?.as === 'paths' ? (pics.given ?? []) : []).flatMap((p) => {
    const path = gone.has(`${p.itemId}\n${p.name}`) ? null : pathOf(p);
    if (!path) missed(pics, p);
    return path ? [{ type: 'localImage', path }] : [];
  });
};
