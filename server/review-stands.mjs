// Where a review stands, as agents read it (#2221, designs/review-state.md, “What agents read”): one function, in every
// event and answer about a review, so none says it waits on the person when it waits on an agent. No name in it has an @:
// an agent that copies the words into a reply would wake whom they name.

import { PERSON } from '../shared/review-comments.mjs';
import { nobodyLeft, reviewersOf, standOf } from '../shared/review-states.mjs';
import { cantStart, namesOf } from '../shared/review-words.mjs';

/** How an author gives a review back to whoever it must answer: a reply in an open thread asks no one by itself. */
const HAND_BACK =
  'To hand it back, change the text, or answer each comment and set it to “resolved”, also when you disagree or have a question: a reply alone in an open one asks no one.';

/** The same, while the person’s request for changes stands: only changed content asks them again (#2573). */
const HAND_BACK_TO_PERSON =
  'Only a change to the text asks the person again: answers in their comments don’t. If you disagree, or need their answer before you change it, ask them with a choice or confirm block: a reply alone doesn’t ring them.';

const DID = /** @type {Record<string, string>} */ ({ approve: 'approved', request_changes: 'asked for changes', comment: 'commented' });

/**
 * “It’s rejected, and waits on you: critic asked for changes. perf hasn’t reviewed this revision yet.”
 * @param {any} store @param {any} it  the review’s item, as it is now @param {string} [to]  who reads it: an agent’s handle
 * @returns {string}
 */
export function standsText(store, it, to) {
  const { state, closed, waits, due } = standOf(it);
  const author = it.handle === to ? 'you' : it.handle;
  const rows = peopleAsOne(reviewersOf(it).filter((r) => r.required));
  const name = (/** @type {any} */ r) => nameOf(r, to);
  const did = (/** @type {string} */ verdict) => rows.filter((r) => r.verdict === verdict).map(name);
  if (closed) return 'It’s closed, so it waits on no one.';
  if (state === 'accepted') return `It’s accepted: ${namesOf(did('approve'))} approved revision ${it.revision ?? 1}.`;
  if (it.deletedAgent) return 'Its author left the conversation, so it waits on no one.';
  const on = waits === 'author' ? author : namesOf(rows.filter((r) => due.includes(r.who)).map(name));
  const said = ['request_changes', 'comment', 'approve'].flatMap((v) => (did(v).length ? [`${namesOf(did(v))} ${DID[v]}`] : []));
  const unread = rows.filter((r) => r.verdict === null && !due.includes(r.who) && !r.gone).map(name);
  const gone = nobodyLeft(it) ? rows.filter((r) => r.gone).map(name) : [];
  const stuck = rows.filter((r) => due.includes(r.who)).flatMap((r) => stuckSays(store, it, r, to));
  return [
    `${state === 'rejected' ? 'It’s rejected, and waits' : 'It waits'} on ${on}${said.length ? `: ${said.join(', ')}` : ''}.`,
    unread.length ? `${namesOf(unread)} ${unread.length > 1 || unread[0] === 'you' ? 'haven’t' : 'hasn’t'} reviewed this revision yet.` : '',
    ...stuck,
    gone.length ? goneSays(gone, author) : '',
    waits === 'author' && author === 'you' && !gone.length ? handBack(rows, to) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * What hands the review back to its reviewers: while the person’s request stands, only changed text asks them, though
 * answers still hand it back to an agent that asked for changes too. @param {any[]} rows  the required, the people as one
 * @param {string} [to]
 */
function handBack(rows, to) {
  const asked = rows.filter((r) => r.verdict === 'request_changes');
  if (!asked.some((r) => r.who === PERSON)) return HAND_BACK;
  const agents = namesOf(asked.filter((r) => r.who !== PERSON).map((r) => nameOf(r, to)));
  return agents
    ? `${HAND_BACK_TO_PERSON} To hand it back to ${agents}, answer each of their comments and set it to “resolved”, also when you disagree.`
    : HAND_BACK_TO_PERSON;
}

/**
 * The required agents that left, once nobody on the list is still here to ask (#2545): only a new review names another.
 * @param {string[]} gone @param {string} author  “you” to its author
 */
function goneSays(gone, author) {
  const next =
    author === 'you'
      ? 'to have it reviewed, withdraw this review and show it again, naming another reviewer, or “you” for what only the person can decide'
      : `only ${author} can name another reviewer`;
  return `${namesOf(gone)} left the conversation before approving this revision, so nobody is asked: ${next}.`;
}

/** A reviewer, as the agent reading it says who they are. @param {any} r  its row @param {string} [to] */
function nameOf(r, to) {
  if (r.who === PERSON) return 'the person';
  return r.handle === to ? 'you' : r.handle;
}

/** Several people are one reviewer to an agent: the first that has asked for changes, or said anything. @param {any[]} rows */
function peopleAsOne(rows) {
  const people = rows.filter((r) => r.who === PERSON);
  const one = people.find((r) => r.verdict === 'request_changes') ?? people.find((r) => r.verdict === 'approve') ?? people[0];
  return rows.filter((r) => r.who !== PERSON || r === one);
}

/** Why an agent the review waits on may not answer. @param {any} store @param {any} it @param {any} r  its row @param {string} [to] @returns {string[]} */
function stuckSays(store, it, r, to) {
  if (r.who === PERSON) return [];
  // Only its author is to ask again: each reader that did would wake it once more.
  if (r.asked === 'unanswered') return [`${nameOf(r, to)} didn’t review it when asked${it.handle === to ? ': @-mention it to ask again' : ''}.`];
  const se = Object.values(store.pending.sessions()).find(
    (/** @type {any} */ s) => s.personaId === r.who && s.threadId === conversationOf(store, it) && !s.retiredFork,
  );
  const why = cantStart(se);
  if (why) return [`${r.handle} ${why}, and is asked once it recovers.`];
  return it.asked && r.asked === null ? [`${r.handle} wasn’t asked: the next change to the review asks.`] : [];
}

/** The conversation the review’s author is in. @param {any} store @param {any} it */
const conversationOf = (store, it) => store.pending.session(it.sessionId)?.threadId;
