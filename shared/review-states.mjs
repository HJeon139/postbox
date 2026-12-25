// Where a review stands, whose turn it is, and what a send changes (#2217, #2221, designs/review-state.md): the one file
// that reads or writes inside an item’s `reviews`, for the server and the page. Each reviewer, the person included, is in
// a state of their own on the revision on screen: nothing said, a verdict that stands, or comments alone. The review’s
// state comes from its required reviewers’, worked out each time, so it can’t go out of step with them.
//
// An entry of `reviews` is { handle, personaId } or { person, personId }, with { verdict?, revision, threads, awaits }:
// threads are those it spoke in or opened again, and awaits those its author still has to answer. Who a reviewer is, is
// its persona’s id, or PERSON, so no function has a case for the person but where several people share it.

import { ASKING } from './catalog.mjs';
import { ADDRESSED, PERSON } from './review-comments.mjs';
import { waitsOf } from './review-waits.mjs';

/** The item’s fields these answers depend on, which an index kept from them watches (marked-items.mjs). */
export const REVIEW_KEYS = ['required', 'asked', 'reviews', 'closed', 'revision', 'deletedAgent', 'answer', 'review'];

const APPROVE = 'approve';
const CHANGES = 'request_changes';
// An early entry has its reviewer’s handle alone: two of those are still two reviewers.
const whoOf = (/** @type {any} */ r) => (r.person ? PERSON : (r.personaId ?? r.handle));
const revisionOf = (/** @type {any} */ item) => item.revision ?? 1;
const decides = (/** @type {any} */ r) => r.verdict === APPROVE || r.verdict === CHANGES;

/**
 * One reviewer’s entries, read newest first: its newest (last), the verdict it left on that revision (left), and on the
 * revision on screen its newest (latest), the verdict that stands (stands) and the entry that gave it (given).
 * @typedef {{ last: any, left: string | null, latest: any, stands: string | null, given: any }} Said
 */
/** @type {Readonly<Said>} */
const NOTHING = Object.freeze({ last: null, left: null, latest: null, stands: null, given: null });

/**
 * Every entry, oldest first. An answer from before the person’s were kept among them (#1143) is only in item.answer, and
 * is read as theirs. @param {any} item @returns {any[]}
 */
function entriesOf(item) {
  const kept = item.reviews ?? [];
  if (!item.answered || item.closed) return kept;
  const a = item.answer;
  const revision = a?.revision ?? revisionOf(item);
  if (kept.some((/** @type {any} */ r) => r.person && r.revision === revision)) return kept;
  const verdict = a?.action === 'submit' && decides(a.values ?? {}) ? a.values.verdict : 'comment';
  return [...kept, { person: true, verdict, revision, threads: [] }];
}

/** @param {Map<any, any>} map @param {any} key @param {any} r @param {number} now  the revision on screen */
function addTo(map, key, r, now) {
  const e = map.get(key) ?? { ...NOTHING, last: r };
  if (!e.left && decides(r) && r.revision === e.last.revision) e.left = r.verdict;
  if (r.revision === now) {
    e.latest ??= r;
    if (!e.stands && decides(r)) Object.assign(e, { stands: r.verdict, given: r });
  }
  map.set(key, e);
}

/**
 * What each reviewer has said, in one pass. The person’s holds each of them by their id (people), and whether any of
 * them ever asked for changes (objected). An entry that names no one, from before they
 * were named, is of whoever spoke next, so a request nobody could clear never stands. @param {any} item
 * @returns {Map<string, any>}
 */
function recordsOf(item) {
  const now = revisionOf(item);
  const by = new Map();
  /** @type {Map<string | null, Said>} */
  const people = new Map();
  /** Each person’s threads, on every revision. @type {Map<string | null, string[]>} */
  const threads = new Map();
  let objected = false;
  /** @type {string | null} */
  let next = null;
  for (const r of entriesOf(item).toReversed()) {
    addTo(by, whoOf(r), r, now);
    if (!r.person) continue;
    next = r.personId ?? next;
    addTo(people, next, r, now);
    if (!threads.has(next)) threads.set(next, []);
    threads.get(next)?.push(...r.threads);
    objected ||= r.verdict === CHANGES;
  }
  if (people.size) by.set(PERSON, { ...by.get(PERSON), people, threads, objected, ...together(people) });
  return by;
}

/**
 * The people as one reviewer (designs/review-state.md, “Several people”): a request for changes is its own person’s to
 * clear, and with none standing, anyone’s approval answers for them all. The one the author still has to answer comes
 * first, but for one that approved with a comment open. @param {Map<string | null, Said>} people  newest first
 */
function together(people) {
  const each = [...people].filter(([, e]) => e.latest);
  const objects = each.filter(([, e]) => e.stands === CHANGES);
  const waiting = each.find(([, e]) => turnOfRecord(e) === 'author');
  const approved = each.some(([, e]) => e.stands === APPROVE) ? APPROVE : null;
  return {
    stands: objects.length ? CHANGES : approved,
    latest: (waiting ?? objects[0] ?? each[0])?.[1].latest ?? null,
  };
}

/**
 * Whose turn one reviewer’s record says it is. One stored before awaits was is the author’s. The person’s request for
 * changes waits on changed content alone: answers in their comments don’t ask them again (#2573).
 * @param {Said} e @param {string} [who] @returns {'done' | 'reviewer' | 'author'}
 */
function turnOfRecord(e, who) {
  if (e.stands === APPROVE) return 'done';
  if (who === PERSON && e.stands === CHANGES) return 'author';
  return !e.latest || e.latest.awaits?.length === 0 ? 'reviewer' : 'author';
}

/**
 * Who must approve: its list, or the person; and the person from when they asked for changes. An agent that left the
 * conversation while on it is marked gone (listWithout, server/review-required.mjs). It counts while its request
 * for changes waits on the author (#2554), and no longer once that’s answered, or while its approval stands, kept only when
 * it was the last to leave: an approver that leaves others behind comes off, so their verdicts decide. With nobody else to
 * count, those that left stay, never asked, so the review waits on its author, who names another, rather than on the
 * person (#2545). @param {any} item @param {Map<string, any>} by
 */
function requiredFrom(item, by) {
  const stands = (/** @type {any} */ e) => e?.stands === APPROVE || (e?.stands === CHANGES && turnOfRecord(e) === 'author');
  const named = item.required?.length ? item.required : [{ who: PERSON }];
  const here = named.filter((/** @type {any} */ r) => !r.gone || stands(by.get(r.who)));
  const list = here.length ? here : named;
  return by.get(PERSON)?.objected && !list.some((/** @type {any} */ r) => r.who === PERSON) ? [...list, { who: PERSON }] : list;
}
/** @param {any} item @returns {{ who: string, handle?: string }[]} */
export const requiredOf = (item) => requiredFrom(item, recordsOf(item));
/**
 * Whether everyone a review names has left, with no approval of theirs standing: whatever its author answers, only a new
 * review, naming another, can be accepted. @param {any} item @returns {boolean}
 */
export const nobodyLeft = (item) =>
  Boolean(item.required?.length) &&
  item.required.every((/** @type {any} */ r) => r.gone) &&
  !standOf(item).each.some((/** @type {any} */ r) => r.gone && r.stands === APPROVE);
/**
 * Whether the person’s need on a review outlasts the turn that asked them (designs/review-state.md, “The person’s
 * need”): it names its reviewers, or a temporary agent updated it as its author (#2417), in a turn of its own that
 * counts for neither agent. Otherwise the review is a block of its author’s turn that asked (#69). @param {any} item
 */
export const needOutlastsTurn = (item) => Boolean(item.required || item.actedBy?.length);
/** Whether a review that names its reviewers requires this one. @param {any} item @param {string} who */
export const isRequired = (item, who) => Boolean(item.required) && requiredOf(item).some((r) => r.who === who);

/**
 * The whole reading. state is worked out whether the review is closed or not, so a closed one says how it ended. each is
 * every required reviewer with its record and its turn; due, who is asked now; waits, whom the review waits on.
 * @param {any} item
 * @returns {{ state: 'review' | 'rejected' | 'accepted', closed: boolean, each: any[], due: string[], waits: 'agents' | 'author' | 'person' | null }}
 */
export function standOf(item) {
  const by = recordsOf(item);
  const each = requiredFrom(item, by).map((r) => {
    const e = by.get(r.who) ?? NOTHING;
    return { ...r, ...e, turn: turnOfRecord(e, r.who) };
  });
  const state = stateOf(each);
  const closed = Boolean(item.closed);
  if (closed || item.deletedAgent || state === 'accepted') return { state, closed, each, due: [], waits: null };
  const due = dueOf(item, each);
  return { state, closed, each, due, waits: waitsFrom(each, due) };
}

/** Rejected wins: one request for changes among five approvals. @param {any[]} each */
function stateOf(each) {
  if (each.some((r) => r.stands === CHANGES)) return 'rejected';
  return each.every((r) => r.stands === APPROVE) ? 'accepted' : 'review';
}

/** Whom an open review waits on: its author while a request for changes isn’t answered, whoever reads it meanwhile. @param {any[]} each @param {string[]} due */
function waitsFrom(each, due) {
  if (due.includes(PERSON)) return 'person';
  const unanswered = each.some((r) => r.stands === CHANGES && r.turn === 'author');
  return unanswered || !due.length ? 'author' : 'agents';
}

/**
 * Who is asked now, of those whose turn it is: first the agents with something to look at again, and any asked already,
 * since nothing anyone else does takes a question back; then, once its author owes no one an answer, the other agents;
 * last the person. An agent that left is never asked; while its approval is missing, nor is the person, whose own can’t
 * accept the review: it waits on its author, who names another (#2545). @param {any} item @param {any[]} each
 * @returns {string[]}
 */
function dueOf(item, each) {
  const theirs = each.filter((r) => r.turn === 'reviewer' && !r.gone);
  const agents = theirs.filter((r) => r.who !== PERSON);
  const first = agents.filter((r) => Object.hasOwn(item.asked ?? {}, r.who) || r.left !== APPROVE || answeredSince(item, r));
  const whos = (/** @type {any[]} */ of) => of.map((r) => r.who);
  if (first.length) return whos(first);
  if (each.some((r) => r.turn === 'author')) return [];
  if (agents.length) return whos(agents);
  return each.some((r) => r.gone && r.stands !== APPROVE) ? [] : whos(theirs);
}

/** Whether a comment of the reviewer’s own was addressed, or lost its text, since it last reviewed. @param {any} item @param {any} r */
function answeredSince(item, r) {
  const { addressed, outdated } = waitsOf(item, r.handle);
  return addressed > 0 || (outdated > 0 && outdated >= r.last.revision);
}

/** @param {any} item */
export const reviewState = (item) => standOf(item).state;
/** @param {any} item */
export const waitsOn = (item) => standOf(item).waits;
/** @param {any} item */
export const dueNow = (item) => standOf(item).due;

/** Whether a block that asks waits on the person: a review on its turns, any other until it’s answered. @param {any} it */
export function waitsOnPerson(it) {
  if (it?.kind !== 'block' || !it.valid || !ASKING.has(it.block?.type)) return false;
  return it.block.type === 'review' ? dueNow(it).includes(PERSON) : !it.answered;
}

/** Whether an agent asked to review this revision hasn’t given its word. @param {any} item @param {string} who */
export function owes(item, who) {
  if (!item || !Object.hasOwn(item.asked ?? {}, who)) return false;
  const { each, waits } = standOf(item);
  return waits !== null && each.some((r) => r.who === who && r.turn === 'reviewer');
}

/** One person’s own record: theirs, or what was said before anyone was named. @param {any} e @param {string | null | undefined} personId */
const ownRecord = (e, personId) => e?.people.get(personId ?? null) ?? e?.people.get(null);

/**
 * The verdict of one reviewer that stands on a review’s revision now: approve, request_changes, or null. A comment never
 * replaces one. It ends with the revision it was said of, and when the review closes.
 * @param {any} item @param {string | undefined} who  a persona’s id, or PERSON @param {string | null} [personId]  which of them, for their own
 * @returns {string | null}
 */
export function standing(item, who, personId) {
  if (item.closed || !who) return null;
  const e = recordsOf(item).get(who);
  return (personId !== undefined && who === PERSON ? ownRecord(e, personId) : e)?.stands ?? null;
}

/** The newest entry of one reviewer’s, on any revision, or null. @param {any} item @param {string} who */
export const lastOf = (item, who) => (item.reviews ?? []).findLast((/** @type {any} */ r) => whoOf(r) === who) ?? null;
/** The newest entry under a handle, which a thread names its starter by. @param {any} item @param {string} handle */
export const lastByHandle = (item, handle) => (item.reviews ?? []).findLast((/** @type {any} */ r) => r.handle === handle) ?? null;
/** The threads its author still has to answer one reviewer in. @param {any} item @param {string} who @returns {string[]} */
export const awaitsOf = (item, who) => recordsOf(item).get(who)?.latest?.awaits ?? [];
/** Whether the person ever sent anything on it, on any revision. @param {any} item */
export const personSpoke = (item) => recordsOf(item).has(PERSON);

/**
 * The line under a review’s header: each required reviewer in their order, then anyone else whose verdict stands. The
 * person is a row for each who spoke on this revision, or one that names no one. verdict is what they said of this
 * revision, and revision the last one they spoke on.
 * @param {any} item
 * @returns {{ who: string, handle?: string, gone?: boolean, personId?: string | null, verdict: string | null, revision: number | null, turn: string, required: boolean, asked: string | null }[]}
 */
export function reviewersOf(item) {
  const by = recordsOf(item);
  const list = requiredFrom(item, by);
  const row = (/** @type {any} */ r, /** @type {Said} */ e, /** @type {boolean} */ required) => ({
    ...r,
    verdict: e.stands ?? (e.latest ? 'comment' : null),
    // Whether an agent had received the review’s pictures when it gave the verdict that stands (#2581): absent before.
    pictures: e.given?.pictures ?? null,
    revision: e.last?.revision ?? null,
    turn: turnOfRecord(e, r.who),
    required,
    asked: item.asked?.[r.who] ?? null,
  });
  const rows = (/** @type {any} */ r, /** @type {boolean} */ required) => {
    const e = by.get(r.who) ?? NOTHING;
    const spoke = r.who === PERSON ? [...(e.people ?? [])].filter(([, x]) => x.latest) : [];
    return spoke.length ? spoke.map(([personId, x]) => row({ ...r, personId }, x, required)).reverse() : [row(r, e, required)];
  };
  const others = [...by].filter(([who, e]) => e.stands && !list.some((r) => r.who === who)).reverse();
  return [
    ...list.flatMap((r) => rows(r, true)),
    ...others.flatMap(([who, e]) => rows(who === PERSON ? { who } : { who, handle: e.last.handle }, false)),
  ].filter((r) => r.required || r.verdict !== 'comment');
}

/** The verdicts said of one revision, in the order given: what the revision menu shows. @param {any} item @param {number} revision */
export const verdictsOn = (item, revision) => (item.reviews ?? []).filter((/** @type {any} */ r) => r.revision === revision && decides(r));
/** The threads of other people’s requests that stand, which one person’s approval leaves as they are: those they spoke in, and those the review’s journal says they started (#2217). @param {any} item @param {string | null} [personId] */
export function othersThreads(item, personId) {
  const you = recordsOf(item).get(PERSON);
  const mine = ownRecord(you, personId);
  const others = new Set([...(you?.people ?? [])].filter(([, e]) => e !== mine && e.stands === CHANGES).map(([id]) => id));
  const started = (item.block?.threads ?? []).filter((/** @type {any} */ t) => others.has(t.person)).map((/** @type {any} */ t) => t.id);
  return new Set([...(you?.threads ?? [])].flatMap(([id, ids]) => (others.has(id) ? ids : [])).concat(started));
}

/**
 * The reviews with one entry more, awaiting an answer in each of its threads and in those its reviewer still waited in
 * on this revision, but for what it resolved itself: a third comment never hides the first two.
 * @param {any} item @param {any} entry @param {string[]} [resolved]  what it resolves as it’s sent
 */
export function withEntry(item, entry, resolved = []) {
  const e = recordsOf(item).get(whoOf(entry));
  const before = (entry.person ? ownRecord(e, entry.personId) : e)?.latest;
  const left = (before?.awaits ?? before?.threads ?? []).filter((/** @type {string} */ id) => !resolved.includes(id));
  return [...(item.reviews ?? []), { ...entry, awaits: [...new Set([...left, ...entry.threads])] }];
}

/**
 * The reviews once their author updated the review in place: each reviewer’s newest entry on this revision, required or
 * not, less what the update answered. A thread left open isn’t answered, and neither is one that was addressed already,
 * where the reviewer said “not yet”, until its author says something in it. null when nothing was answered.
 * @param {any} item  as it was @param {any[]} threads  as the update leaves them @returns {any[] | null}
 */
export function answeredBy(item, threads) {
  const was = new Map((item.block.threads ?? []).map((/** @type {any} */ t) => [t.id, t]));
  const is = new Map(threads.map((t) => [t.id, t]));
  const waits = (/** @type {string} */ id) => {
    const [b, t] = [was.get(id), is.get(id)];
    return t?.status === 'open' || (t?.status === ADDRESSED && b?.status === ADDRESSED && t.comments.length === b.comments.length);
  };
  const newest = new Set([...recordsOf(item).values()].flatMap((e) => (e.people ? [...e.people.values()] : [e]).map((x) => x.latest)));
  let answered = false;
  const reviews = (item.reviews ?? []).map((/** @type {any} */ r) => {
    const had = r.awaits ?? r.threads;
    const awaits = had.filter(waits);
    if (!newest.has(r) || awaits.length === had.length) return r;
    answered = true;
    // Its author has read it, so what it said isn’t sent again (taken, review-rereview.mjs).
    const { unheard, ...heard } = r;
    return { ...heard, awaits, ...(unheard && awaits.length ? { unheard } : {}) };
  });
  return answered ? reviews : null;
}

/**
 * The reviews with what no function here reads any more left out, so they don’t grow with a review’s finished comments
 * (#2217): a plain comment its reviewer has said something after, and each thread that’s finished, a person’s too. Who
 * started a person’s thread is in the review’s journal, which gives it as each thread’s person, so another’s approval
 * still leaves one finished and opened again (othersThreads). An entry on a revision before the review’s now awaits
 * nothing it can still be asked: only the revision on screen has a turn. An entry from before awaits were kept stays whole.
 * @param {any[] | undefined} reviews @param {(threadId: string) => boolean} isOpen @param {number} [revision]  the review’s now
 */
export function folded(reviews, isOpen, revision = 1) {
  /** Each reviewer’s newer entry. @type {Map<string, any>} */
  const newer = new Map();
  const out = [];
  /** @type {string | null} */
  let person = null;
  // One that names no one is of whoever spoke next (recordsOf), so that entry stays too, and says who.
  const says = new Set();
  let unnamed = false;
  for (const r of reviews ?? []) {
    if (!r.person) continue;
    if (unnamed && r.personId) says.add(r);
    unnamed = !r.personId;
  }
  for (const r of (reviews ?? []).toReversed()) {
    if (r.person) person = r.personId ?? person;
    const key = r.person ? `${PERSON} ${person}` : whoOf(r);
    const entry = r.awaits ? { ...r, threads: r.threads.filter(isOpen), awaits: r.revision < revision ? [] : r.awaits } : r;
    const after = newer.get(key);
    if (after?.awaits && r.awaits && !decides(r) && !says.has(r)) {
      if (r.person) after.threads = [...new Set([...entry.threads, ...after.threads])];
      continue;
    }
    newer.set(key, entry);
    out.push(entry);
  }
  return out.reverse();
}

/** The reviews with a reviewer’s newest marked as one its author wasn’t woken for, so it can be sent again. @param {any} item @param {string} who */
export function unheardBy(item, who) {
  const last = lastOf(item, who);
  return (item.reviews ?? []).map((/** @type {any} */ r) => (r === last ? { ...r, unheard: true } : r));
}
