// Re-review (#2216): when a review’s agent addresses (resolves) a reviewer’s thread, revised or not, or revises the text
// of one, the reviewer gets a Re-review entry, an entry of its own source pointing at the block
// (designs/rooms-at-scale.md, “What an entry is”). Entries are never merged, but one turn takes all of a reviewer’s that
// wait on one block, and each is read from the block as it is when the turn starts, so the reviewer reads the newest
// revision once. An update that neither addresses nor revises one of its threads makes none, and the person is never
// woken for it. A reviewer the review requires is asked for its verdict instead (#2221, review-turns.mjs, nextTurn), by an
// entry of the same source. The reviewer settles its addressed threads with review_block: an approval resolves them, and resolve or
// reopen name them (designs/review-experience.md, “Re-review”, decisions 1 and 8).

import { ADDRESSED, commentAt, OUTDATED, PERSON, startedBy } from '../shared/review-comments.mjs';
import { splitLines } from '../shared/review-diff.mjs';
import { sendOf } from '../shared/review-send.mjs';
import { awaitsOf, isRequired, lastByHandle, lastOf, owes, requiredOf, standing, unheardBy } from '../shared/review-states.mjs';
import { waitsOf } from '../shared/review-waits.mjs';
import { namesOf } from '../shared/review-words.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { countWake, REVIEW_STOPPED } from './chain-stop.mjs';
import { reopened } from './review-reopen.mjs';
import { checkAsks, noReviewSays, staleNotice } from './review-turns.mjs';
import { threadNow } from './review-working.mjs';

/** The statuses of a thread that waits on someone: its author, or its starter. */
const WAITING = new Set(['open', ADDRESSED]);

/** The text a thread is on, its lines whole. @param {string[]} lines @param {any} t */
const linesOf = (lines, t) => (typeof t.line === 'number' ? lines.slice(t.line - 1, t.endLine ?? t.line).join('\n') : '');

/**
 * Whether a revision is over a thread that waited: it addressed it, or its text changed or went.
 * @param {any} before @param {any} after @param {string[]} was @param {string[]} now
 */
const over = (before, after, was, now) =>
  (after.status === ADDRESSED && before.status !== ADDRESSED) || Boolean(after.outdated && !before.outdated) || linesOf(was, before) !== linesOf(now, after);

/**
 * Whether an update answers a reviewer’s “not yet”, said in its own addressed thread, which stays addressed: with a word
 * of the author’s there, or a revision, as a required one is answered (answeredBy, shared/review-states.mjs). No other
 * update does, so nothing but an answer asks it again.
 * @param {any} existing @param {any} patch @param {any} before @param {any} after  the thread, as it was and will be
 */
function answersNotYet(existing, patch, before, after) {
  if (before.status !== ADDRESSED || after.status !== ADDRESSED) return false;
  const handle = before.comments[0].author.slice(1);
  if (!awaitsOf(existing, lastByHandle(existing, handle)?.personaId ?? handle).includes(before.id)) return false;
  return after.comments.length > before.comments.length || patch.revision !== undefined;
}

/**
 * The Re-review entries a review’s update makes, one for each reviewer whose threads it is over (#2216): one it
 * addresses, revised or not, as the author resolving a reviewer’s comment asks that reviewer again; or, in a revision,
 * one whose text changed or went. A revision that opens a closed review asks for every comment it leaves addressed:
 * addressed while it was closed, or before, its reviewer wasn’t asked, or that went unread (dropSpent). As a function that sends them once the update is written, so each reads it. Read before
 * the write, which patches the item in place. The person’s threads make none: they read them when they look.
 * @param {any} apps @param {any} author  the session that revises @param {any} existing  the review as it is
 * @param {any} patch  the revision to write @param {string} where  the thread the review is in
 * @param {{ after?: any }} [o]  a turn still changing what’s reviewed, whose end the entries wait for
 * @returns {() => string[]}  sends them, and returns who was asked
 */
export function rereview(apps, author, existing, patch, where, { after } = {}) {
  if (patch.block?.type !== 'review') return () => [];
  const before = new Map((existing.block.threads ?? []).map((t) => [t.id, t]));
  const was = splitLines(existing.block.content);
  const now = splitLines(patch.block.content);
  /** @type {Set<string>} */
  const handles = new Set();
  const required = new Set((existing.required ?? []).map((/** @type {any} */ r) => r.handle));
  for (const t of patch.block.threads ?? []) {
    const b = before.get(t.id);
    const starter = b?.comments[0]?.author;
    if (!b || typeof starter !== 'string' || starter[0] !== '@' || startedBy(b, author.handle) || required.has(starter.slice(1))) continue;
    // A finished one the author addresses again, with a reply, asks too; and so does one the chain’s cap kept from asking.
    const asks = ((WAITING.has(b.status) || t.status === ADDRESSED) && over(b, t, was, now)) || answersNotYet(existing, patch, b, t);
    if (asks || (t.status === ADDRESSED && existing.closed) || (t.status === ADDRESSED && existing.unasked?.includes(starter.slice(1))))
      handles.add(starter.slice(1));
  }
  // Read as written, as what decides a write reads (tests/store-held-guard.test.mjs).
  const members = apps.sessions.pendingIn(author.threadId);
  return () => send(apps, { author, handles, members, existing, patch, where, after });
}

/**
 * Sends each reviewer its Re-review, pointing at the block, and returns who was asked. One the chain’s cap stopped is
 * kept on the item (unasked), so the author’s next update asks it. @param {any} apps
 * @param {{ author: any, handles: Set<string>, members: any[], existing: any, patch: any, where: string, after?: any }} r
 * @returns {string[]}
 */
function send(apps, { author, handles, members, existing, patch, where, after }) {
  const asked = [];
  const unasked = new Set(existing.unasked);
  for (const handle of handles) {
    // The agent that reviewed, not another that took its handle since.
    const by = lastByHandle(existing, handle)?.personaId;
    const se = members.find((/** @type {any} */ s) => s?.handle === handle && !s.retiredFork && (by === undefined || s.personaId === by));
    if (!se) continue;
    if (countWake(apps, where)) {
      apps.sessions.tell(author.id, `@${handle} wasn’t asked to re-review ${patch.block.id}: ${REVIEW_STOPPED}`);
      unasked.add(handle);
      continue;
    }
    const event = { blockId: patch.block.id, revision: patch.revision ?? existing.revision ?? 1, action: 'rereview', from: author.handle };
    // No blockItemId: a re-review isn’t the person’s answer, so its turn never marks theirs read (answerDelivered).
    const message = { kind: 'event', event };
    apps.delivery.send({ sessionId: se.id, threadId: where, source: 'rereview', itemId: existing.id, from: author.handle, message }, { after });
    asked.push(handle);
    unasked.delete(handle);
  }
  if (unasked.size || existing.unasked?.length) apps.threads.patchItem(where, existing.id, { unasked: [...unasked] });
  return asked;
}

/** The revision a reviewer last reviewed. @param {any} it  the review’s item @param {string} handle */
const lastReviewed = (it, handle) => lastByHandle(it, handle)?.revision ?? 1;

/**
 * Whether a Re-review has nothing left for its reviewer, so it starts no turn (#1975): the review is gone or closed, or,
 * on the revision it last reviewed, every thread of the reviewer’s was settled since, or is open for its author.
 * @param {any} it  the review’s item now, or null @param {string} handle  the reviewer’s
 */
function spent(it, handle) {
  if (!it || it.closed) return true;
  const reviewed = lastReviewed(it, handle);
  const { addressed, outdated } = waitsOf(it, handle);
  return (it.revision ?? 1) <= reviewed && !addressed && outdated < reviewed;
}

/**
 * Settles an agent’s waiting re-reviews that are spent, and what it was to hear of its own review that’s no longer true,
 * so none starts a turn. @param {any} delivery @param {string} sessionId
 */
export function dropSpent(delivery, sessionId) {
  for (const e of delivery.waiting(sessionId)) {
    const event = e.source === 'review' ? e.message?.event : null;
    const notice = event?.action === 'no_review' || event?.action === 'left';
    if (notice && staleNotice(delivery.store.pending.item(e.threadId, e.itemId ?? ''), event)) delivery.patch(e, { state: 'delivered' });
    if (e.source !== 'rereview') continue;
    const { handle, personaId } = delivery.store.pending.session(sessionId) ?? {};
    const it = delivery.store.pending.item(e.threadId, e.itemId ?? '');
    // One the review requires is asked for its verdict, so its ask is spent once it doesn’t owe one (#2221).
    if (it && isRequired(it, personaId) ? !owes(it, personaId) : spent(it, handle)) delivery.patch(e, { state: 'delivered' });
  }
}

/** The reviewers the author’s next update asks, with this one, whose wake didn’t go. @param {any} it @param {string} handle */
const owed = (it, handle) => [...new Set([...(it.unasked ?? []), handle])];

/**
 * A Re-review entry as its turn is given it: read from the block as it is now, so however many wait, the reviewer
 * reads the newest revision, and the revision it last reviewed. Its threads come as the turn starts (withItsThreads).
 * @param {any} it  the review’s item, or null once it’s gone @param {string} handle  the reviewer’s @param {any} message
 */
export function rereviewMessage(it, handle, message) {
  if (!it) return message;
  const values = { reviewed: lastReviewed(it, handle), ...requiredOfIt(it, handle) };
  return { ...message, event: { ...message.event, itemId: it.id, revision: it.revision ?? 1, values } };
}

/** Whether a turn’s message is a Re-review of a review there still is. @param {any} message */
export const isRereview = (message) => message.event?.action === 'rereview' && Boolean(message.event.itemId && message.event.values);

/**
 * A Re-review with each of the reviewer’s threads to settle: those it started that still wait, and
 * those whose text a revision since its last review took, which only a reply reopens. Each has the text it is on now, or
 * the excerpt of the text that went, and the last comment in it.
 * @param {{ apps: { reviews: import('./review-store.mjs').ReviewStore } }} rt @param {any} se  the reviewer’s session @param {string} where @param {any} message
 */
export async function withItsThreads(rt, se, where, message) {
  const { itemId, values } = message.event;
  const given = (/** @type {any} */ more) => ({ ...message, event: { ...message.event, values: { ...values, ...more } } });
  try {
    return given(await rt.apps.reviews.read(where, itemId, (book) => threadsOf(book, se.handle, values.reviewed)));
  } catch (e) {
    return given({ unread: /** @type {Error} */ (e).message });
  }
}

/** The most of its threads a re-review gives its reviewer: the newest, as a turn gives the person’s comments (#2217). */
const GIVEN = 50;

/**
 * The reviewer’s threads that wait, the newest GIVEN of them, and how many more there are. Read from the open threads
 * and the reviewer’s outdated ones, never the review’s whole history.
 * @param {import('./review-store.mjs').Review} book @param {string} handle @param {number} reviewed  the revision it last reviewed
 */
async function threadsOf({ index, item, words, keptSince }, handle, reviewed) {
  const lines = splitLines(item.block.content);
  const now = { revision: item.revision ?? 1, content: item.block.content, keptSince };
  const by = `@${handle}`;
  const open = [...index.open.values()].filter((t) => t.by === by);
  const went = [...(index.outdatedOf.get(by) ?? [])].filter((t) => t.on >= reviewed);
  const all = [...open, ...went].sort((a, b) => b.key - a.key);
  const own = all.slice(0, GIVEN).sort((a, b) => a.n - b.n);
  const last = await words(own.flatMap((t) => t.comments.slice(-1)));
  const threads = await Promise.all(own.map((t, i) => threadNow(t, [last[i]], now)));
  const given = threads.map((t) => ({
    threadId: t.id,
    at: `${commentAt(t)}${t.outdated ? ` of revision ${t.outdated.revision}` : ''}`,
    status: t.status,
    ...(t.outdated ? { was: t.outdated.excerpt } : { now: cutText(linesOf(lines, t), 300) }),
    last: { author: t.comments[0].author, text: t.comments[0].text },
  }));
  return { threads: given, more: all.length - own.length };
}

/**
 * What an ask says besides, of a reviewer the review requires (#2221): who reviews it too, and the verdict it left last,
 * null when it never reviewed it. @param {any} it @param {string} handle
 */
function requiredOfIt(it, handle) {
  const list = requiredOf(it);
  const own = it.required && list.find((r) => r.handle === handle);
  if (!own) return {};
  const others = list.filter((r) => r !== own && r.who !== PERSON).map((r) => r.handle);
  return { last: lastOf(it, own.who)?.verdict ?? (lastOf(it, own.who) ? 'comment' : null), others, person: list.some((r) => r.who === PERSON) };
}

const LEFT = /** @type {Record<string, string>} */ ({ approve: 'approved it', request_changes: 'asked for changes', comment: 'commented' });

/** “perf reviews it too, and the person once you both approve.” @param {string[]} others @param {boolean} person */
function alongside(others, person) {
  if (!others.length) return person ? ' The person reviews it once you approve.' : '';
  const too = ` ${namesOf(others)} ${others.length > 1 ? 'review' : 'reviews'} it too`;
  return person ? `${too}, and the person once you ${others.length > 1 ? 'all' : 'both'} approve.` : `${too}.`;
}

/** How a reviewer answers an ask: with its verdict, for the revision it read. @param {number} revision */
const giveVerdict = (revision) =>
  `Then call review_block with revision: ${revision} and your verdict: “approve”, or “request_changes” with comments that say what to change. “comment” hands it back undecided. If you can’t review it, say why in your reply, without @-mentioning its author, who is told when your turn ends.`;

/** The threads that wait, or why they aren’t here. @param {string[]} each @param {string} [unread] @param {number} [more]  those not given @param {string} [id] */
function waitText(each, unread, more = 0, id = '') {
  if (unread) return `Your threads on it couldn’t be read. ${unread}`;
  const rest = more
    ? `\n${more.toLocaleString('en-US')} more of your threads wait: read_message { id: "${id}" } reads the review’s threads a page at a time.`
    : '';
  return each.length ? `Your threads that wait:\n${each.join('\n')}${rest}` : 'None of your threads wait now.';
}

/**
 * The Re-review as its reviewer reads it. @param {any} event
 */
export function rereviewText(event) {
  const { reviewed, threads = [], unread, last, others, person, more } = event.values ?? {};
  const read = `Read it with read_message { id: "${event.itemId ?? event.blockId}" }.`;
  if (others && last === null)
    return `[Postbox] @${event.from} asks you to review “${event.blockId}” (revision ${event.revision}).${alongside(others, person)}\n${read} ${giveVerdict(event.revision)}`;
  const left = others ? `, and ${LEFT[last]}` : '';
  const head =
    event.revision > reviewed
      ? `[Postbox] @${event.from} revised your review of “${event.blockId}” to revision ${event.revision} (you last reviewed revision ${reviewed}${left}).`
      : `[Postbox] @${event.from} addressed your threads on “${event.blockId}” in revision ${event.revision}, the one you reviewed.`;
  const each = threads.map(
    (/** @type {any} */ t) =>
      `- ${t.at} (${t.status}, thread ${t.threadId})${t.now ? `, now “${t.now}”` : ''}: ${t.last.author}: ${t.last.text}${t.was ? `\nIt was on:\n${t.was.replace(/^/gm, '> ')}` : ''}`,
  );
  return [
    others ? `${head} It needs your verdict again.` : head,
    waitText(each, unread, more, event.itemId ?? event.blockId),
    ...(others ? [`${read} ${giveVerdict(event.revision)}`] : []),
    `${others ? 'In review_block' : `${read} Then review_block with revision: ${event.revision}`}, verdict “approve” resolves each of yours that’s addressed; resolve: [threadIds] or reopen: [threadIds] settles the ones you name; a comment with threadId replies in one, and reopens an outdated or resolved one.`,
  ].join('\n');
}

/**
 * A reviewer’s own threads settled at its re-review (#2216, decision 1): an approval resolves each of its addressed ones,
 * and resolve and reopen name threads it started that wait or were resolved. A thread it didn’t start is its starter’s
 * or the person’s to settle, so naming one refuses the review.
 * @param {any[]} threads @param {string} handle  the reviewer’s
 * @param {{ verdict?: string, resolve: string[], reopen: string[] }} asked
 * @param {string} [content]  the draft now, where a resolved thread whose text went is put back if it can be
 * @returns {{ ok: false, message: string } | { threads: any[], resolved: string[], reopened: string[] }}
 */
export function settle(threads, handle, { verdict, resolve, reopen }, content) {
  const mine = (/** @type {any} */ t) => startedBy(t, handle);
  const byId = new Map(threads.map((t) => [t.id, t]));
  const stray = [...resolve, ...reopen].find((id) => !byId.has(id) || !mine(byId.get(id)));
  if (stray)
    return { ok: false, message: `Nothing was added: ${stray} isn’t a thread you started on this draft, so it’s its starter’s or the person’s to settle.` };
  const gone = [...resolve, ...reopen].find((id) => byId.get(id).status === OUTDATED);
  if (gone)
    return { ok: false, message: `Nothing was added: ${gone} is outdated: its text is gone from the draft. A comment with threadId: "${gone}" reopens it.` };
  /** @type {string[]} */
  const resolved = [];
  /** @type {string[]} */
  const reopenedIds = [];
  const out = threads.map((t) => {
    if (!mine(t)) return t;
    if (reopen.includes(t.id) && t.status !== 'open') {
      reopenedIds.push(t.id);
      return reopened(t, content);
    }
    if ((!resolve.includes(t.id) && !(verdict === 'approve' && t.status === ADDRESSED)) || t.status === 'resolved') return t;
    resolved.push(t.id);
    return { ...t, status: 'resolved' };
  });
  return { threads: out, resolved, reopened: reopenedIds };
}

/**
 * The agent was stopped before it heard a review, or a re-review: whoever sent it is told, as a mention’s sender is, and
 * it can be sent again (taken, unasked). What it said is on the block. @param {any} rt @param {any} se  who was
 * stopped @param {any} e  the entry @param {{ how: string, by?: string }} what  what happened to it, and who stopped it
 */
export function reviewStopped(rt, se, e, { how, by }) {
  const it = rt.store.pending.item(e.threadId, e.itemId);
  const sender = rt.sessions.pendingIn(rt.threads.conversationToWrite(e.threadId)).find((/** @type {any} */ x) => x.handle === e.from && !x.retiredFork);
  if (!it || !sender) return;
  // What no verdict said, which its author was to hear: it reads so at its next turn.
  if (e.source === 'review' && e.message.event.action !== 'review')
    return how === 'stopped' ? rt.sessions.tell(se.id, noReviewSays(e.message.event)) : undefined;
  // One on the review’s list, counted now or not: stopped, it’s found as one that didn’t answer (#2221); removed, it’s asked
  // no more, and its author hears that it left (reviewerLeft, #2545).
  const listed = it.required?.some((/** @type {any} */ r) => r.who === se.personaId);
  if (e.source === 'rereview' && listed) return how === 'stopped' ? checkAsks(rt, se.id, { stopped: by === 'you' }) : undefined;
  if (e.source === 'rereview') rt.threads.patchItem(e.threadId, it.id, { unasked: owed(it, se.handle) });
  else rt.threads.patchItem(e.threadId, it.id, { reviews: unheardBy(it, sender.personaId) });
  const what = e.source === 'rereview' ? `was asked to re-review ${it.block.id}` : `heard your review of ${it.block.id}`;
  rt.sessions.tell(sender.id, `@${se.handle} was ${how} before it ${what}. It’s all on the block; send it again if @${se.handle} should act on it.`);
}

/**
 * Whether a sender still here is told of a review or re-review that an agent removed never heard: by reviewStopped, or, when
 * the agent was the last its review required, as its removal succeeds (reviewerLeft, #2545). When neither tells, what
 * waited is passed on with the rest the agent left unread (unread-left.mjs, #2553). @param {any} rt @param {any} e  the entry
 */
export function removedTells(rt, e) {
  // As reviewStopped finds them: the review, and its sender while it’s still here.
  const it = e.message?.event?.from && rt.store.pending.item(e.threadId, e.itemId);
  const here = rt.sessions.pendingIn(rt.threads.conversationToWrite(e.threadId)).some((/** @type {any} */ x) => x.handle === e.from && !x.retiredFork);
  if (!it || !here) return false;
  return e.source === 'rereview' || e.message.event.action === 'review';
}

/** Why a request for changes that says nothing isn’t sent. @param {string} author */
export const SAY_WHAT = (author) => `Your review wasn’t sent: add a comment that says what to change. ${author} wasn’t woken.`;

/**
 * The verdict a reviewer’s review is taken with, or why it isn’t sent (sendOf, shared/review-send.mjs), as the person’s
 * is (blocks.mjs, reviewSend): one that changes nothing would wake its author for nothing (#1975). Two are taken though
 * the verdict stands: an approval that resolves comments of the reviewer’s own, and one its author wasn’t woken for, at
 * the chain’s cap, sent again. Request changes needs no words while a comment of the reviewer’s own is open.
 * @param {any} it @param {{ handle: string, personaId: string }} reviewer
 * @param {{ verdict?: string, says: boolean, resolved: string[], threads: any[] }} review  threads: the review’s, as it leaves them
 * @returns {{ verdict?: string, message?: string }}
 */
export function taken(it, { handle, personaId }, { verdict, says, resolved, threads }) {
  if (lastOf(it, personaId)?.unheard) return { verdict };
  const stands = standing(it, personaId);
  const own = threads.filter((t) => startedBy(t, handle));
  const sent = sendOf(stands, {
    verdict,
    says,
    settles: verdict === 'approve' && resolved.length > 0,
    asks: own.some((t) => t.status === 'open'),
  });
  if (!sent.nothing) return sent;
  if (sent.nothing === 'words' && verdict === 'comment')
    return { message: `Your review wasn’t sent: “comment” needs a comment that says what’s open. ${it.handle} wasn’t woken.` };
  if (sent.nothing === 'words' && verdict === 'request_changes') return { message: SAY_WHAT(it.handle) };
  // Its comments addressed, a reviewer that still says no has only to say what’s missing, or its author hears nothing.
  const addressed = own.filter((t) => t.status === ADDRESSED).map((t) => t.id);
  const still =
    stands === 'request_changes' && addressed.length ? ` To still ask for changes, say what’s missing in ${namesOf(addressed)}, or name it in reopen.` : '';
  return {
    message: `Nothing new to send on revision ${it.revision ?? 1}: no comment, no thread of yours changed, and your verdict stands as it was. ${it.handle} wasn’t woken.${still}`,
  };
}

/** What review_block’s reply says it settled. @param {string[]} resolved @param {string[]} reopened */
export const settledText = (resolved, reopened) => [
  ...(resolved.length ? [`resolved ${resolved.join(', ')}`] : []),
  ...(reopened.length ? [`reopened ${reopened.join(', ')}`] : []),
];
