// Where a review stands, on its block (#2221, designs/review-state.md, “What the person sees”): its state and whom it
// waits on, as tags after the title; a line under the header with each required reviewer; and the marks its border and
// its name come from. All of it is worked out by shared/review-states.mjs, as the server does.

import { PERSON } from '/shared/review-comments.mjs';
import { nobodyLeft, requiredOf, reviewersOf, reviewState, standOf } from '/shared/review-states.mjs';
import { cantStart, namesOf } from '/shared/review-words.mjs';
import { client, liveSessions, S } from './client.mjs';
import { h, icon } from './dom.mjs';
import { WeakElements } from './held-weakly.mjs';
import { meId } from './needs-mine.mjs';
import { called } from './profile-tab.mjs';

const STATES = /** @type {Record<string, [string, string?]>} */ ({
  review: ['In review'],
  rejected: ['Rejected', 'x'],
  accepted: ['Accepted', 'check'],
});
/** Most names the header says before it counts the rest. */
const NAMED = 2;

/** Whether a person’s entry is the one looking’s: named as them, or as no one. @param {string | null | undefined} personId */
const isMe = (personId) => !personId || personId === meId();
/** @param {string} personId */
const nameOf = (personId) => called(S().people?.[personId]) || 'Someone else';
/** The session of an agent a review names, in its conversation. @param {any} item @param {string} who */
function sessionOf(item, who) {
  const room = S().sessions[item.sessionId]?.threadId;
  return liveSessions().find((/** @type {any} */ se) => se.personaId === who && se.threadId === room);
}

/**
 * Whom the review waits on, as the header says it; you, when that’s the one looking. The person’s turn is anyone’s: one
 * whose request for changes stands isn’t asked again until the text changes (#2573).
 * @param {any} item @param {{ due: string[], waits: string | null }} stand @returns {{ text: string, you: boolean } | null}
 */
function waitsFor(item, { due, waits }) {
  if (item.deletedAgent && !item.closed) return { text: 'Its author left', you: false };
  if (waits === null) return null;
  if (waits === 'author') return { text: `Waiting on ${item.handle}`, you: false };
  if (waits === 'person') return { text: 'Waiting on you', you: true };
  const agents = requiredOf(item).filter((r) => due.includes(r.who));
  return {
    text: `Waiting on ${namesOf(
      agents.map((r) => r.handle ?? ''),
      NAMED,
    )}`,
    you: false,
  };
}

/** The state’s words: how a closed review ended, and which revision it’s of while an older one is on screen. @param {any} item @param {any} stand @param {boolean} past */
function stateTag(item, { state, closed }, past) {
  const [word, mark] = STATES[state];
  if (closed) return { text: state === 'review' ? 'Closed' : `Closed · ${word.toLowerCase()}`, mark: 'x' };
  return { text: past ? `${word} · revision ${item.revision ?? 1}` : word, mark };
}

/**
 * The tags after a review’s title, and what the block carries for its border and its name.
 * @param {any} item @param {{ past: boolean, titleId: string }} on  past: an older revision is on screen
 * @returns {{ tags: HTMLElement[], labelledBy: string, mark: (el: HTMLElement) => void }}
 */
export function standingTags(item, { past, titleId }) {
  const stand = standOf(item);
  const { text, mark } = stateTag(item, stand, past);
  const waits = waitsFor(item, stand);
  const [stateId, waitsId] = [`${titleId}-state`, `${titleId}-waits`];
  const tags = [h('span.status-tag.rv-state', { id: stateId }, mark ? icon(mark, 'i-sm') : null, text)];
  if (waits) tags.push(h(waits.you ? 'span.status-tag.rv-waits-you' : 'span.rv-waits', { id: waitsId }, waits.text));
  return {
    tags,
    labelledBy: [titleId, stateId, ...(waits ? [waitsId] : [])].join(' '),
    mark(el) {
      el.dataset.review = stand.closed ? 'closed' : stand.state;
      if (waits?.you) el.dataset.waits = 'you';
    },
  };
}

const SAID = /** @type {Record<string, string>} */ ({ approve: 'approved', request_changes: 'asked for changes', comment: 'commented' });
/** What a verdict’s line adds of the review’s pictures (#2581): nothing when its reviewer received them. */
const PICTURES_SAID = /** @type {Record<string, string>} */ ({
  'not-received': ' without having received the pictures',
  'files-given': ' given the pictures only as files to open',
});
const MARKS = /** @type {Record<string, string>} */ ({ approve: 'check', request_changes: 'x' });

/** What became of an ask to an agent whose turn it is, when it isn’t simply on its way. @param {any} item @param {any} r @param {string[]} due */
function askedWords(item, r, due) {
  if (r.gone) return 'left the conversation'; // so its review waits on its author (#2545)
  if (r.asked === 'unanswered') return 'didn’t review it when asked';
  if (!due.includes(r.who)) return '';
  return cantStart(sessionOf(item, r.who)) || (item.asked && r.asked === null ? 'wasn’t asked' : '');
}

/** What one reviewer’s place in the line says after its name. @param {any} item @param {any} r  its row (reviewersOf) @param {string[]} due @param {boolean} you */
function placeOf(item, r, due, you) {
  const asked = r.who === PERSON ? '' : askedWords(item, r, due);
  if (r.verdict === null) {
    if (asked) return asked;
    const now = item.revision ?? 1;
    return `${you ? 'haven’t' : 'hasn’t'} reviewed ${r.revision === null ? 'it' : `revision ${now}`} yet`;
  }
  // An agent’s verdict given without the review’s pictures says so (#2581), and one given them only as files to open
  // (Kiro, Antigravity) says that; the owner keeps either from holding the verdict.
  const said = `${SAID[r.verdict]}${PICTURES_SAID[r.pictures] ?? ''}`;
  return r.turn === 'reviewer' && !item.closed ? `${said}; ${asked || `${item.handle} answered`}` : said;
}

/**
 * The line under the header: each required reviewer and where they stand, then anyone else whose verdict stands. It’s
 * drawn again as one of their sessions changes, as when an agent it waits on is out of quota or recovers: the block is
 * drawn only as its item changes. @param {any} item
 */
export function standingLine(item) {
  const el = h('div.rv-who', rowsOf(item));
  lines.add(el);
  itemOn.set(el, item);
  return el;
}

/** The lines drawn, and the review each is of, held weakly (held-weakly.mjs). */
const lines = new WeakElements();
/** @type {WeakMap<HTMLElement, any>} */
const itemOn = new WeakMap();
const KEEP = 32;
client.on((/** @type {any} */ ch) => {
  if (ch.type !== 'session') return;
  const who = S().sessions[ch.data.id]?.personaId;
  if (lines.size > KEEP) for (const el of lines) if (!el.isConnected) lines.delete(el);
  for (const el of lines) {
    const item = itemOn.get(el);
    if (!el.isConnected || !item?.required?.some((/** @type {any} */ r) => r.who === who)) continue;
    const rows = rowsOf(item);
    if (rows.map((r) => r.textContent).join() !== [...el.children].map((r) => r.textContent).join()) el.replaceChildren(...rows);
  }
});

/** @param {any} item @returns {HTMLElement[]} */
function rowsOf(item) {
  const { due, closed } = standOf(item);
  const rows = reviewersOf(item);
  // Once every agent on the list left without approving, it’s held for its author, so the person isn’t asked (#2545).
  const agents = rows.some((r) => r.required && r.who !== PERSON) && !nobodyLeft(item);
  const row = (/** @type {any} */ r) => {
    const you = r.who === PERSON && isMe(r.personId);
    const mark = MARKS[r.verdict ?? ''];
    const name = you ? 'You' : (r.handle ?? nameOf(r.personId));
    const last = r.who === PERSON && r.verdict === null && agents && !closed && !due.includes(PERSON);
    const says = last ? [h('b', 'You’re'), 'asked last'] : [h('b', name), placeOf(item, r, due, you)];
    return h('span.rv-who-is', { class: r.verdict ?? '' }, mark ? icon(mark, 'i-sm') : null, ...says, r.required ? null : '(not required)');
  };
  return rows.map(row);
}

/**
 * What a verdict does besides on a review that doesn’t require the person, said before it’s sent: an approval leaves it
 * with the agents it names, and a request for changes makes them one it needs. For an agent that left, it waits on its
 * author, who has its request to answer (#2554), or, with nobody left, another reviewer to name, whatever the person says
 * (#2545). @param {any} item @param {string} verdict
 */
export function verdictAlso(item, verdict) {
  const required = reviewersOf(item).filter((r) => r.required);
  if (required.some((r) => r.who === PERSON) || reviewState(item) === 'accepted') return '';
  if (verdict === 'comment') return '';
  if (verdict === 'request_changes' && !nobodyLeft(item)) return 'You’ll be asked to approve it too';
  const left = new Set(required.filter((r) => r.turn !== 'done').map((r) => (r.gone ? item.handle : (r.handle ?? ''))));
  return left.size ? `It still waits on ${namesOf([...left], NAMED)}` : '';
}
