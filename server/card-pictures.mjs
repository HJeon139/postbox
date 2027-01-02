// Agents see a card as the person does (designs/architecture/card-pictures.md): Postbox draws it in view_app’s browser once
// the person has allowed that, and gives the picture to its author as it’s shown or changed, to the reviewers it asks, and
// to an agent that reads it. A picture never holds a card back: one that can’t be taken is only said to be missing.

import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { answersWithImages } from './adapters/tool-pictures.mjs';
import { shownBy, updatedAs } from './block-changes.mjs';
import { browserNow, captureOf, hashOf, inTime, trim } from './card-capture.mjs';
import { paused } from './card-queue.mjs';
import { READ_CARD, READ_ITEM } from './read-message.mjs';
import { roomFor } from './review-picture-room.mjs';
import { asIs, askedOf, inOrder } from './review-pictures.mjs';
import { save } from './view-app/save-picture.mjs';

/** @typedef {import('./view-app/card-parts.mjs').CardParts} CardParts */
/** @typedef {import('./card-capture.mjs').Card} Card */

/** How many cards it’s remembered which agent had, the newest: an older one is only given again. */
const REMEMBERED = 2000;

/** The cards whose look is their layout. Code reads as well as text, progress changes at every step, and an app has view_app. */
const DRAWN = new Set(['choice', 'form', 'table', 'card', 'confirm', 'image', 'review']);
/** @param {any} item */
const isDrawn = (item) =>
  item?.kind === 'block' && item.valid && DRAWN.has(item.block?.type) && (item.block.type !== 'review' || item.block.format === 'markdown');

/** Which look of each card each agent had last, and the picture it was given of it, in each Postbox. @type {WeakMap<object, Map<string, { look: string, picture?: string | null }>>} */
const given = new WeakMap();

/**
 * What of a card its agents are given once: its content, and whether it’s answered or closed. Not a review’s threads or
 * verdicts, which would send every reviewer its picture again at each word. @param {any} item
 */
function lookOf({ block, files, answered, closed }) {
  const { threads: _threads, ...shown } = block;
  return hashOf([shown, files ?? null, Boolean(answered), Boolean(closed)]);
}

/** Whether an agent has yet to get a card as it looks now. @param {any} rt @param {string} sessionId @param {any} item */
const isNewTo = (rt, sessionId, item) => given.get(rt)?.get(`${sessionId} ${item.id}`)?.look !== lookOf(item);

/**
 * Notes the look an agent was given: as it was when its picture was asked for, since a change made meanwhile is a look of
 * its own. @param {any} rt @param {string} sessionId @param {any} item @param {string} look  lookOf, before the wait @param {string | null} [picture]  what it was given (pictureOf), null for not all of one; without, what it had stands
 */
function noteGiven(rt, sessionId, item, look, picture) {
  let had = given.get(rt);
  if (!had) given.set(rt, (had = new Map()));
  const key = `${sessionId} ${item.id}`;
  const before = had.get(key)?.picture;
  had.delete(key);
  had.set(key, { look, picture: picture === undefined ? before : picture });
  trim(had, REMEMBERED);
}

/** What a picture shows, pixel for pixel, and how tall the card is, which may grow below it. @param {CardParts} p */
const pictureOf = ({ parts, total }) => hashOf([total, parts.map((b) => b.toString('base64'))]);

/** Whether a picture is the one an agent was given last, pixel for pixel. @param {any} rt @param {string} sessionId @param {any} item @param {CardParts} p */
const looksTheSame = (rt, sessionId, item, p) => given.get(rt)?.get(`${sessionId} ${item.id}`)?.picture === pictureOf(p);

/** Notes a picture that failed in a turn. After a second time, turns go on without it, and read_message still tries. @param {any} rt @param {string} sessionId @param {any} item @param {string} look */
function noteFailed(rt, sessionId, item, look) {
  const once = `failed ${look}`;
  noteGiven(rt, sessionId, item, given.get(rt)?.get(`${sessionId} ${item.id}`)?.look === once ? look : once);
}

/** @param {number} n */
const count = (n) => n.toLocaleString('en-US');

/** What a card’s pictures don’t show, if anything. @param {CardParts} p */
function leftOut({ total, shown, blocked, unfinished }) {
  return [
    shown < total ? `They show the top ${count(shown)} of its ${count(total)} px.` : '',
    blocked ? `${blocked === 1 ? '1 picture from another site isn’t' : `${blocked} pictures from other sites aren’t`} loaded in it; the person sees them.` : '',
    unfinished ? 'Some of it was still being drawn.' : '',
  ].filter(Boolean);
}

/** The card’s pictures by name, top to bottom, as many as a tool’s answer carries beside what it has. @param {any} item @param {CardParts} p @param {{ data: string }[]} [beside] */
function named(item, { parts }, beside = []) {
  let bytes = REVIEW_PICTURES.bytes - beside.reduce((n, i) => n + Buffer.byteLength(i.data, 'base64'), 0);
  const fit = parts.filter((b) => (bytes -= b.length) >= 0);
  return fit.map((b, i) => ({
    name: `${item.block.id}${parts.length > 1 ? `, part ${i + 1} of ${parts.length}` : ''}, as the person sees it`,
    mimeType: 'image/png',
    data: b.toString('base64'),
  }));
}

/** What an agent’s backend can do. @param {any} rt @param {string} sessionId */
const capabilitiesOf = (rt, sessionId) => rt.adapters.get(rt.personas.forSession(rt.session(sessionId))?.backend)?.capabilities;

/**
 * An answer with the card’s pictures, and what they leave out. An agent here that calls tools from scripts gets them as
 * files in its folder (capabilities.scriptsTools). Notes the look it gives, and the picture if all of it went.
 * @param {any} rt @param {string} sessionId @param {any} r @param {any} item @param {CardParts} p @param {string} look  lookOf, before the wait
 */
async function shownWith(rt, sessionId, r, item, p, look) {
  const remote = Boolean(rt.personas.forSession(rt.session(sessionId))?.remote?.hostId);
  const caps = capabilitiesOf(rt, sessionId);
  if (caps?.scriptsTools && !answersWithImages(caps, { remote })) {
    const said = await asFiles(rt, sessionId, item, p);
    noteGiven(rt, sessionId, item, look, said.length ? pictureOf(p) : null);
    return { ...r, message: [r.message, ...said].filter(Boolean).join('\n\n') };
  }
  const images = named(item, p, r.images);
  noteGiven(rt, sessionId, item, look, images.length < p.parts.length ? null : pictureOf(p));
  const cut = images.length < p.parts.length ? [`${p.parts.length - images.length} of its pictures didn’t fit in this answer.`] : [];
  return { ...r, message: [r.message, [...leftOut(p), ...cut].join(' ')].filter(Boolean).join('\n\n'), images: [...(r.images ?? []), ...images] };
}

/**
 * The card’s pictures as files, each look over the last, and what’s said of them. Named by the item, as two cards in one
 * folder may share the id their agents gave them. @param {any} rt @param {string} sessionId @param {any} item @param {CardParts} p
 */
async function asFiles(rt, sessionId, item, p) {
  const paths = await Promise.all(p.parts.map((png, i) => save(rt, sessionId, `card-${item.id}.${i + 1}.png`, png)));
  if (!paths.every(Boolean)) return [];
  return [[`The card as the person sees it, to open and look at with view_image: ${paths.join(', ')}.`, ...leftOut(p)].join(' ')];
}

/** The newest card an agent’s conversation calls this, its own first. @param {any} rt @param {any} se @param {string} id @returns {Card | null} */
export function cardCalled(rt, se, id) {
  const threads = rt.threads.conversationThreads(se.threadId);
  const found = threads.flatMap((/** @type {string} */ threadId) =>
    rt.store
      .items(threadId)
      .filter((/** @type {any} */ item) => item.id === id || item.block?.id === id)
      .map((/** @type {any} */ item) => ({ threadId, item })),
  );
  const drawn = found.filter((/** @type {Card} */ c) => isDrawn(c.item));
  return drawn.findLast((/** @type {Card} */ c) => c.item.sessionId === se.id) ?? drawn.at(-1) ?? null;
}

/** view_app for a card, once its browser is there. @param {any} rt @param {string} sessionId @param {Card} card @param {{ region?: unknown }} [o] */
export async function viewCard(rt, sessionId, card, { region } = {}) {
  const { id } = card.item.block;
  const look = lookOf(card.item);
  const whole = region ? ' region is for apps, so this is the whole card.' : '';
  try {
    return await shownWith(
      rt,
      sessionId,
      { ok: true, message: `${id} as the person sees it in the conversation.${whole}` },
      card.item,
      await captureOf(rt, card, { asked: true }).parts,
      look,
    );
  } catch (e) {
    return { ok: false, message: `Postbox couldn’t take a picture of ${id}: ${/** @type {Error} */ (e).message}` };
  }
}

/** The card a call’s answer is about: the one it showed, changed or read from its start. @param {any} rt @param {string} sessionId @param {{ name: string, args: any, r: any, turn: any }} call @returns {Card | null} */
function cardOf(rt, sessionId, { name, args, r, turn }) {
  if (name === 'read_message') return args?.from || args?.cursor ? null : (r[READ_CARD] ?? r[READ_ITEM] ?? null);
  if (name !== 'show_block' && name !== 'update_block') return null;
  const se = rt.session(sessionId);
  // A temporary agent may change a review its parent showed.
  const find = name === 'update_block' ? updatedAs : shownBy;
  const { where, existing } = find(rt.apps, sessionId, String(args?.block?.id ?? ''), turn?.threadId ?? se.threadId, se);
  return existing ? { threadId: where, item: existing } : null;
}

/**
 * A call’s answer with the picture of the card it showed, changed or read, for an agent here whose backend sees a
 * tool’s images. An author gets each look of its card once. Before the person was ever asked about the browser, the
 * answer names the call that asks them, since showing a card asks them nothing.
 * @param {any} rt @param {string} sessionId @param {{ name: string, args: any, r: any, turn: any }} call
 */
export async function withCardPicture(rt, sessionId, call) {
  const { name, r } = call;
  if (!r || r.ok === false) return r;
  const card = cardOf(rt, sessionId, call);
  if (!card || !isDrawn(card.item)) return r;
  if (capabilitiesOf(rt, sessionId)?.images !== true) return r;
  const browser = browserNow(rt);
  const { id } = card.item.block;
  if (browser === 'unasked' && name === 'show_block') return { ...r, message: `${r.message} To see it as the person does: view_app { appId: "${id}" }.` };
  if (browser !== 'ready') return r;
  if (!isNewTo(rt, sessionId, card.item) && name !== 'read_message') return r;
  const look = lookOf(card.item);
  try {
    const p = await inTime(captureOf(rt, card), call.turn?.abort?.signal);
    if (name === 'read_message' || !looksTheSame(rt, sessionId, card.item, p)) return await shownWith(rt, sessionId, r, card.item, p, look);
    noteGiven(rt, sessionId, card.item, look);
    return { ...r, message: `${r.message} Its picture is the same as the one you have.` };
  } catch (e) {
    return {
      ...r,
      message: `${r.message}\n\nPostbox couldn’t take a picture of it: ${/** @type {Error} */ (e).message} view_app { appId: "${id}" } tries again.`,
    };
  }
}

/**
 * The turn’s message with the pictures of the cards that ask its agent to review them, each look once, in the room its
 * other pictures leave; or the message itself, at once, with none. For a backend that takes pictures as parts, here.
 * @param {any} rt @param {any} se @param {any} turn @param {any} message @param {{ adapter: any, hostId: string | null }} o
 */
export function withCardPictures(rt, se, turn, message, { adapter, hostId }) {
  if (hostId || adapter?.capabilities?.promptImages !== 'parts' || asIs(turn, message) || browserNow(rt) !== 'ready' || paused(rt)) return message;
  const due = askedOf(rt, se).filter(({ it }) => isDrawn(it) && isNewTo(rt, se.id, it));
  if (!due.length) return message;
  // The review that started the turn first, so an older one never takes its room.
  const cards = inOrder(rt, se, turn, due).map(({ where, it }) => ({ threadId: where, item: it }));
  return withDrawn(rt, se, turn, message, cards);
}

/**
 * Each card comes whole, or waits for the agent’s next turn and is named; only one too large for any turn is cut. A card
 * whose picture failed reads as text, and its picture is tried once more, next turn.
 * @param {any} rt @param {any} se @param {any} turn @param {any} message @param {Card[]} cards
 */
async function withDrawn(rt, se, turn, message, cards) {
  const room = await roomFor(message, () => null, { remote: false, as: 'parts' });
  const signal = turn.abort?.signal;
  const tried = cards.slice(0, room.count).map((c) => ({ item: c.item, look: lookOf(c.item), capture: captureOf(rt, c) }));
  const all = await Promise.all(tried.map((c) => inTime(c.capture, signal).catch(() => null)));
  signal?.throwIfAborted();
  const drawn = /** @type {ReturnType<typeof partsOf>} */ ([]);
  const waiting = cards.slice(room.count).map((c) => c.item.block.id);
  for (const [i, { item, look, capture }] of tried.entries()) {
    const p = all[i];
    if (!p) {
      // One that never had its turn wasn’t tried.
      if (capture.begun) noteFailed(rt, se.id, item, look);
      continue;
    }
    if (looksTheSame(rt, se.id, item, p)) {
      noteGiven(rt, se.id, item, look);
      continue;
    }
    const parts = partsOf(item, p);
    const fit = fitting(parts, room);
    const most = fitting(parts, REVIEW_PICTURES).length;
    if (!most) {
      // No turn can carry it, so none is promised: its review reads as text.
      noteGiven(rt, se.id, item, look);
      continue;
    }
    if (!fit.length || (fit.length < parts.length && (drawn.length || most === parts.length))) {
      waiting.push(item.block.id);
      continue;
    }
    if (fit.length < parts.length) fit[0].says += ` ${parts.length - fit.length} of its pictures didn’t fit in this message.`;
    room.count -= fit.length;
    room.bytes -= fit.reduce((n, d) => n + d.size, 0);
    drawn.push(...fit);
    noteGiven(rt, se.id, item, look, fit.length < parts.length ? null : pictureOf(p));
  }
  if (!drawn.length) return message;
  if (waiting.length)
    drawn[0].says += ` No room here for the pictures of ${waiting.map((id) => `“${id}”`).join(', ')}: read_message gives each, or your next turn does.`;
  return { ...message, attachedPictures: [...(message.attachedPictures ?? []), ...drawn] };
}

/** A card’s pictures as a turn’s message carries them. @param {any} item @param {CardParts} p */
const partsOf = ({ block: { id } }, p) =>
  p.parts.map((data, n) => ({
    name: `${id}.png`,
    type: 'image/png',
    size: data.length,
    data,
    says: [`The card “${id}” as the person sees it${p.parts.length > 1 ? `, part ${n + 1} of ${p.parts.length}` : ''}:`, ...(n ? [] : leftOut(p))].join(' '),
  }));

/** The first of these that fit, in order. @template {{ size: number }} P @param {P[]} parts @param {{ count: number, bytes: number }} room @returns {P[]} */
function fitting(parts, { count: most, bytes }) {
  const past = parts.findIndex((d, n) => n >= most || (bytes -= d.size) < 0);
  return past < 0 ? parts : parts.slice(0, past);
}
