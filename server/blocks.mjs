// Blocks the person acts in: the person’s answer (act), and the cards it dispatches to the code that answers each.
// An agent’s updates to the blocks it showed, and when it has read an answer, are in server/block-update.mjs.

import { ASKING } from '../shared/catalog.mjs';
import { buildEvent } from '../shared/events.mjs';
import { PERSON, VERDICTS } from '../shared/review-comments.mjs';
import { isEarlyPart } from '../shared/review-parts.mjs';
import { sendOf } from '../shared/review-send.mjs';
import { standing } from '../shared/review-states.mjs';
import { appCodeOf } from './apps.mjs';
import { answerQuestion, lateAnswer, waitingQuestion } from './ask-question.mjs';
import { blockTitle } from './block-changes.mjs';
import { releaseNeed } from './card-needs.mjs';
import { answeredAlready, httpError, refuseRetired } from './helpers.mjs';
import { REACT } from './reactions.mjs';
import { changeByPerson } from './review-change.mjs';
import { CORRECT, correctComment } from './review-correct.mjs';
import { partStored, storedPart } from './review-send-parts.mjs';
import { armStall, newestPart } from './review-stall.mjs';
import { STATUS, setThreadStatus, settlePast } from './review-status.mjs';
import { nextTurn } from './review-turns.mjs';
import { resolveToolAsk } from './tool-ask.mjs';
import { resolveViewAsk } from './view-app/consent.mjs';
import { stopRequested } from './write-intent.mjs';

/**
 * The items other than blocks that the person acts in, and what each act does: confirm or cancel a hop, answer a
 * proposal, a permission or a denial, a tool or view_app ask, or stop an allowed call.
 * @type {Record<string, (rt: any, threadId: string, itemId: string, action: string, values: any) => any>}
 */
const ANSWERED_BY = {
  hop: (rt, threadId, itemId, action) => rt.resolveHop(threadId, itemId, action === 'confirm'),
  proposal: (rt, threadId, itemId, action) => rt.resolveProposal(threadId, itemId, action),
  permission: (rt, threadId, itemId, action, values) => rt.resolvePermission(threadId, itemId, action, values),
  denial: (rt, threadId, itemId, action) => rt.resolveDenial(threadId, itemId, action),
  toolask: (rt, threadId, itemId, action) => resolveToolAsk(rt, threadId, itemId, action),
  viewask: (rt, threadId, itemId, action) => resolveViewAsk(rt, threadId, itemId, action),
  allowedcall: (rt, threadId, itemId, action) => stopRequested(rt, threadId, itemId, action),
};

/**
 * The acts that never answer the item they’re on: a reaction, on any message, block or app (#251), the person’s
 * correction of their own comment on a review they answered (#858), and their resolve or reopen of a review’s thread
 * (#2215).
 * @type {Record<string, (rt: any, threadId: string, itemId: string, values: any) => any>}
 */
const NOT_ANSWERS = {
  [REACT]: (rt, threadId, itemId, values) => rt.threads.toggleReaction(threadId, itemId, values?.emoji),
  [CORRECT]: (rt, threadId, itemId, values) => correctComment(rt, threadId, itemId, values),
  [STATUS]: (rt, threadId, itemId, values) => setThreadStatus(rt, threadId, itemId, values),
};

/**
 * Why a block can no longer be answered, or null: withdrawn by its agent, or answered already, which is a repeat the
 * page shows no error for. Each is read as the person saw it and as written, held writes included, so a second
 * answer sent before the first’s write is published (a double click, a second tab) is refused, and a withdrawal held
 * behind a commit says so (#2003).
 */
function refusal(rt, threadId, it) {
  const held = rt.store.pending.item(threadId, it.id) ?? it;
  const closed = [it, held].find((b) => b.closed?.by === 'agent')?.closed;
  const again = it.block.type === 'review' ? 'a change to its content' : 'an update to it';
  if (closed) return { message: `@${closed.handle} withdrew this, so it no longer asks. Only a new block, or ${again}, can ask again.` };
  // A review stays open after a verdict, for more comments and a new verdict, until the person dismisses it (#2215).
  if (it.block.type === 'review' && [it, held].some((b) => b.closed))
    return { message: 'You dismissed this review, so it takes no more comments. Say it in a message instead.' };
  if (it.block.type === 'review') return null;
  if (it.answered || held.answered) return { message: 'You already answered this. Only a new block, or an update to it, can ask again.', answered: true };
  return null;
}

/** Refuses an answer the block can’t take now: closed, answered already, or to a revision it has no more. @param {any} rt @param {string} threadId @param {any} it @param {{ locks: boolean, revision?: number }} of */
function refuseAnswer(rt, threadId, it, { locks, revision }) {
  const refused = refusal(rt, threadId, it);
  if (refused) throw refused.answered ? answeredAlready(refused.message) : httpError(409, refused.message);
  if (revision !== undefined && !Number.isInteger(revision)) throw httpError(422, 'The revision you answered must be a whole number.');
  if (locks) refuseStale(rt, threadId, it, revision);
}

/**
 * Refuses an answer to a revision the agent replaced while the person was answering, so an approval never lands on
 * text they didn’t see (#123); their page keeps the draft and shows what changed. The revision as written counts too,
 * so an update held behind a commit isn’t answered as the one before it (#2003).
 * @param {any} rt @param {string} threadId @param {any} it @param {number} [revision]
 */
function refuseStale(rt, threadId, it, revision) {
  const current = rt.store.pending.item(threadId, it.id)?.revision ?? it.revision ?? 1;
  if (revision === undefined || (revision === current && revision === (it.revision ?? 1))) return;
  throw Object.assign(
    httpError(
      409,
      `This changed while you were answering: you answered revision ${revision}, and it’s now revision ${current}. Look it over, then answer again.`,
    ),
    { code: 'stale' },
  );
}

/**
 * The person’s send on a review, with the verdict it’s taken with (sendOf, shared/review-send.mjs): words sent with the
 * verdict that stands are a comment. One that would change nothing is refused, since it would wake the review’s agent
 * for nothing (#1975, #2215), and so is any once that agent was removed, since nobody would hear it (#2217). As written,
 * so a send held behind a commit counts. @param {any} rt @param {string} threadId @param {any} it @param {any} values
 * @param {string} [personId]  who sends it: a verdict is measured against their own
 */
function reviewSend(rt, threadId, it, values, personId) {
  if (it.deletedAgent)
    throw httpError(409, 'That agent isn’t in this conversation any more, so it can’t hear a review. Dismiss it, or say it in a message instead.');
  if (!VERDICTS.includes(values?.verdict)) return values;
  const stands = standing(rt.store.pending.item(threadId, it.id) ?? it, PERSON, personId);
  const { verdict, nothing } = sendOf(stands, { verdict: values.verdict, says: Boolean(values.comments?.length) });
  if (nothing === 'stands') throw httpError(422, 'Nothing new to send: your verdict stands as it is. Add a comment, or choose another verdict.');
  if (nothing) throw httpError(422, 'Add a comment, or approve.');
  return { ...values, verdict };
}

/**
 * @param {any} rt @param {string} threadId @param {string} itemId @param {string} action @param {any} values
 * @param {number} [revision]  the revision of the block the person answered, as their page showed it (#123)
 * @param {{ id: string, keep: () => void, may?: () => any }} [sender]  who they are, as a message’s sender is (identity/session.mjs): a
 *   review tells several people apart (#2221)
 */
export function act(rt, threadId, itemId, action, values, revision, sender) {
  const it = rt.store.item(threadId, itemId);
  if (!it) throw httpError(404, 'That block doesn’t exist any more.');
  if (Object.hasOwn(NOT_ANSWERS, action)) return NOT_ANSWERS[action](rt, threadId, itemId, values);
  if (Object.hasOwn(ANSWERED_BY, it.kind)) return ANSWERED_BY[it.kind](rt, threadId, itemId, action, values);
  if (it.kind !== 'block' || !it.valid) throw httpError(409, 'This block can’t be acted on.');
  const answer = { action, values, revision, sender };
  if (it.block.type === 'review' && action === 'submit') return submitReview(rt, threadId, itemId, answer);
  const { event, voice, patch } = answered(rt, threadId, it, answer);
  if (ASKING.has(it.block.type)) {
    const held = rt.store.pending.item(threadId, itemId) ?? it;
    const next = it.block.type === 'review' ? nextTurn(rt.apps, threadId, { ...held, ...patch }) : null;
    rt.threads.patchItem(threadId, itemId, { ...patch, ...next?.patch });
    return told(rt, threadId, it, { event, voice, action, ask: next?.ask });
  }
  return told(rt, threadId, it, { event, voice, action });
}

/**
 * The person’s answer to a block as it’s now, checked: the event its agent hears, what it says in their voice, and what
 * it writes on the block. @param {any} rt @param {string} threadId @param {any} it
 * @param {{ action: string, values: any, revision?: number, sender?: { id: string } }} answer
 */
function answered(rt, threadId, it, { action, values, revision, sender }) {
  // Progress, image and code never ask; a card or table action doesn’t lock the block.
  const locks = ASKING.has(it.block.type);
  const current = it.revision ?? 1;
  refuseAnswer(rt, threadId, it, { locks, revision });
  // Dismiss closes a block that asks without answering it (#106), and the agent hears it as the person’s answer.
  const dismissed = locks && action === 'dismiss';
  const isReview = it.block.type === 'review';
  const given = isReview && action === 'submit' ? reviewSend(rt, threadId, it, values, sender?.id) : values;
  const r = dismissed ? dismissal(it.block, current) : buildEvent(it.block, action, given, { revision: current });
  if (!r.ok) throw Object.assign(httpError(422, r.error), { fieldErrors: r.fieldErrors });
  refuseRetired(rt.s.sessions[it.sessionId]);
  // read: whether the agent has had the answer in a turn yet. Until then an update can’t reopen the block. An
  // AskUserQuestion’s block (#521) is its call’s result, so the agent has it now.
  const patch = {
    answered: true,
    answer: { action, values: r.event.values, voice: r.voice, at: Date.now(), revision: current, read: waitingQuestion(rt, it.id) },
    // An app review answered on the app the page shows: that code is what a later reply is measured against (#2214).
    ...(isReview && it.block.format === 'app' ? { appCode: appCodeOf(rt.apps, it.block.appId, values?.shownVersion) } : {}),
    ...(dismissed ? { closed: { by: 'person', at: Date.now() } } : {}),
  };
  return { event: r.event, voice: r.voice, patch };
}

/**
 * The person’s send on a review, in its turn (review-change.mjs): its comments become their threads on it, in the one
 * write that records the answer (#1143). @param {any} rt @param {string} threadId @param {string} itemId
 * @param {{ action: string, values: any, revision?: number, sender?: { id: string, keep: () => void, may?: () => any } }} answer
 *   sender.may: an answer that refuses the send, asked again as it’s written (the stand-in’s, #2590)
 */
function submitReview(rt, threadId, itemId, answer) {
  const { values, sender } = answer;
  const comments = Array.isArray(values?.comments) ? values.comments : [];
  return changeByPerson(
    rt.apps,
    threadId,
    itemId,
    comments.map((/** @type {any} */ c) => c?.threadId),
    (it, rest) => {
      // A part it has already, sent again as by a second tab resuming the same send: taken, and nothing added; numbered as
      // one it has but with other comments, refused, so no word is dropped as sent (#2217).
      const stored = partStored(it, values ?? {});
      if (stored === 'same') return { says: { ok: true, voice: 'That part of the review was in already.' } };
      if (stored === 'other')
        throw Object.assign(httpError(409, 'Nothing was added: this part of the review was sent before with other comments. Send what’s left as a new send.'), {
          code: 'part-other',
        });
      const { event: said, voice, patch } = answered(rt, threadId, it, answer);
      // A part before a send’s last is stored and told to no one: the last asks whoever is next, for the whole send (#2217).
      const early = isEarlyPart(said.values);
      const theirs = rt.apps.personAnswer(it, said, it.revision ?? 1, { rest, personId: sender?.id, settles: early ? undefined : values?.settles });
      const { event } = theirs;
      const whole = { ...patch, answer: { ...patch.answer, values: event.values }, ...theirs.patch };
      return {
        threads: whole.block?.threads ?? it.block.threads ?? [],
        person: sender?.id ?? null,
        // Shown as done, on the pages and in its reply, only once the event log holds it through a crash (#2602).
        synced: true,
        write(put) {
          // Nothing can refuse it now: Postbox knows who sent a review before it’s drawn, so the others’ pages name them (#2221).
          sender?.keep();
          const next = early ? null : nextTurn(rt.apps, threadId, { ...it, ...whole });
          put({ ...whole, ...next?.patch, ...storedPart(it, values ?? {}) });
          settlePast(rt, { ...it, ...whole });
          const said = told(rt, threadId, it, { event, voice, action: 'submit', ask: next?.ask });
          // Armed with the part’s own time, as its inbox entry has it, which `stalled` counts from.
          const at = early ? newestPart(rt, it.sessionId, it.id) : null;
          if (at !== null) armStall(rt, it.sessionId, it.id, at);
          return said;
        },
      };
    },
    sender?.may,
  );
}

/**
 * The person’s answer, once the block has it, as a line of the conversation, and to the block’s agent.
 * @param {any} rt @param {string} threadId @param {any} it  the block as they answered it @param {{ event: any, voice: string, action: string, ask?: () => any }} said
 *   ask: asks whoever’s turn the review is, once the line is in
 */
function told(rt, threadId, it, { event: ev, voice, action, ask }) {
  // Named as the block is written: a title its agent changed in place, held behind a commit, names it (#2214).
  const line = rt.threads.addItem(threadId, answerItem(rt.store.pending.item(threadId, it.id) ?? it, voice, ev.values));
  ask?.();
  const se = rt.s.sessions[it.sessionId];
  releaseNeed(rt, se, it.id);
  const dismissed = action === 'dismiss' && ASKING.has(it.block.type);
  // A question whose call has gone gets its answer as an event, with its question and labels in words (#521).
  const event = it.question ? { ...ev, question: lateAnswer(it.block, ev.values, dismissed) } : withLine(it, ev, line);
  if (waitingQuestion(rt, it.id)) answerQuestion(rt, it.id, dismissed ? null : ev.values);
  // The answer is an entry in the block’s agent’s inbox, pointing at the block; its event, which the page already has as
  // the person’s voice line, is what its turn is given until Turns builds input from entries (designs/rooms-at-scale.md,
  // “What an entry is”).
  else if (se)
    rt.delivery.send({ sessionId: se.id, threadId, source: 'answer', itemId: it.id, from: 'you', message: { kind: 'event', event, blockItemId: it.id } });
  return { ok: true, voice };
}

/**
 * A review’s send, naming its line, where an agent given only some of its comments reads the rest (#2217).
 * @param {any} it @param {any} ev @param {{ id: string }} line
 */
const withLine = (it, ev, line) => (it.block.type === 'review' ? { ...ev, line: line.id } : ev);

/**
 * The person’s answer as a line of the conversation, in their voice. It says which block it answered and keeps this
 * answer’s review comments, so another agent reads them in any read, and a later answer to the same block, revised,
 * doesn’t change what this one said (#1253). @param {any} it  the block’s item @param {string} voice @param {any} values
 */
function answerItem(it, voice, values) {
  const comments = it.block.type === 'review' && Array.isArray(values?.comments) ? values.comments : [];
  const answerTo = { id: it.block.id, type: it.block.type, handle: it.handle, sessionId: it.sessionId, ...(it.block.title ? { title: it.block.title } : {}) };
  return { kind: 'voice', text: voice, blockItemId: it.id, answerTo, ...(comments.length ? { comments } : {}) };
}

/**
 * The person’s dismissal of a block that asks (#106): an answer with no values.
 * @param {any} block @param {number} revision @returns {{ ok: true, event: any, voice: string }}
 */
const dismissal = (block, revision) => ({
  ok: true,
  event: { blockId: block.id, revision, action: 'dismiss', values: {} },
  voice: `Dismissed: ${blockTitle(block)}`,
});
