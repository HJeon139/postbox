// A message you send (#110, #121, #228): who it goes to (the agents you @-mention, joined if they weren’t here, else
// the one you reply to), whether it waits in the queue for a busy agent or goes now, and the threads it links to,
// which its agents are told how to read. It’s posted when it’s sent, and each agent it goes to gets an inbox entry.

import { cutText } from '../shared/text-parts.mjs';
import { httpError, retiredError } from './helpers.mjs';
import * as queue from './message-queue.mjs';
import { mentionedIn } from './room-mentions.mjs';
import { refuseWhileHeld } from './run-clock-held.mjs';
import { sideSession, threadPersona } from './side-threads.mjs';

/**
 * You send a message: @mentions wake agents (joining them to the thread); otherwise the last speaker replies.
 * `clientId`: the id the page’s outbox gives the message, which it sends again when the response to a try was lost. A
 * repeat is answered with what the first try posted, and stores nothing (#1138).
 * @param {any} rt @param {string} threadId
 * @param {{ text?: string, attachments?: any[], sendNow?: boolean, clientId?: unknown }} [message]  as the route has it
 * @param {{ id: string, keep?: () => void }} [sender]  who sent it (#1742), as the server knows from who is asking, never
 *   read from the message: their id, and what keeps them as someone this Postbox knows (server/identity/session.mjs)
 */
export function sendMessage(rt, threadId, { text = '', attachments = [], sendNow = false, clientId = undefined } = {}, sender = undefined) {
  // As written: a conversation just started behind a held commit isn’t published yet, and its first message is sent (#1292).
  const t = rt.threads.toWrite(threadId);
  // First, before whom it goes to is worked out again: with no @-mention that’s the last speaker, who may have changed
  // since the first try (#1418’s review).
  const retryId = typeof clientId === 'string' && clientId ? clientId.slice(0, 100) : undefined;
  const repeat = retryId && repeatOf(rt, threadId, retryId);
  if (repeat) return repeat;
  text = cutText(String(text), 50000);
  attachments = rt.assets.sentAttachments(attachments);
  // Send now takes its entry at once, so one whose file is still on its way is sent as any message: it goes once the file
  // arrives, and stops no turn for a file it can’t give yet.
  if (rt.uploads.awaited(attachments)) sendNow = false;
  if (!text.trim() && !attachments.length) throw httpError(400, 'Write a message or attach a file first.');
  const { named, all, handles } = mentionedIn(rt, threadId, text);
  const personasOf = (/** @type {string[]} */ hs) => hs.map((h) => rt.personas.byHandle(h)).filter(Boolean);
  // A side or topic thread is answered by the conversation’s own sessions (#110, #128, #228): an agent you
  // @-mention there, or the one you reply to, answers from its one session in the conversation, and the reply shows here.
  // Side threads from before #372 are history: agents talk in the conversation now.
  if (t.kind === 'side') throw httpError(409, 'Side threads are read-only now. Write in the conversation, where the agents talk.');
  // Refuse before anything is posted or joined: a turn for an agent whose backend isn’t registered couldn’t start (#874).
  // Only for one you name: one that only @all names gets the message as the rest do, and its turn fails with the reason,
  // so it doesn’t keep them from hearing (#2261).
  rt.placement.refuseUnregisteredSend(personasOf(named));
  const targets = targetsOf(rt, t, personasOf(handles));
  if (sendNow) changeCourse(rt, targets);
  // Posted when it’s sent, with one entry per agent it goes to (designs/rooms-at-scale.md, “What an entry is”): a busy
  // agent’s waits in its inbox, which its queue lists, and an idle one’s starts its turn (#1404).
  // The sender is kept now: nothing can refuse the send any more, and the turn it starts is worded as it posts, which
  // names a sender only if Postbox knows them.
  sender?.keep?.();
  const { item } = queue.postUserMessage(
    rt,
    threadId,
    // A file still uploading is the stored file if its upload already landed, or waits for it (#2064).
    { text, attachments: rt.uploads.attached(attachments, sender?.id) },
    targets.map(({ se }) => se.handle),
    { ...(sender ? { personId: sender.id } : {}), ...(all ? { toAll: true } : {}) },
  );
  const entries = targets.map(({ se }) =>
    rt.delivery.send({ sessionId: se.id, threadId, source: 'person', itemId: item.id, from: 'you', retryId }, { wake: false }),
  );
  rt.uploads.posted(
    threadId,
    item,
    entries.map((e) => e.sessionId),
  );
  // Send now goes alone: a turn takes its entry ahead of the rest, which wait for the turn after it.
  for (const e of entries) {
    if (sendNow) rt.turnService.takeAlone(e);
    else rt.delivery.wake(e.sessionId);
  }
  const queued = entries.filter((e) => rt.delivery.waiting(e.sessionId).some((x) => x.id === e.id));
  // The send can answer before the stream tells the page that Postbox is finishing.
  return queued.length ? { item, queued, finishing: rt.running.finishing } : { item };
}

/** Send now stops what its agents are doing. @param {any} rt @param {{ se: any }[]} targets */
function changeCourse(rt, targets) {
  // With run clocks on, it would start a turn a clock holds, which it would only hold (#1526).
  if (rt.runClock) for (const { se } of targets) refuseWhileHeld(rt, se.id, 'send-now');
  // Also for one already exiting from a plain Stop (#1040).
  for (const { se } of targets) queue.stopForSendNow(rt, se.id);
}

/**
 * A try of a message the page already sent (#1138): the item its first try posted, found by the retry id its entries
 * carry, whatever became of them since, in the inbox of any agent of the conversation.
 * @param {any} rt @param {string} threadId @param {string} retryId
 */
function repeatOf(rt, threadId, retryId) {
  // The conversation as written: a retry of a first message sent behind a held commit is found, not posted twice (#1292).
  for (const se of rt.sessions.pendingIn(rt.threads.lineage(threadId, (id) => rt.store.pending.thread(id)).at(-1))) {
    const e = rt.delivery.inbox(se.id).find((/** @type {any} */ x) => x.retryId === retryId);
    if (e) return { item: rt.store.pending.item(e.threadId, e.itemId) };
  }
  return null;
}

/**
 * The threads a message of yours links to (#121), as Copy link or the composer’s # gives them, each with its id and
 * title so the agent can read it. Only threads of the same conversation: read_conversation reads no others.
 * @param {string} threadId @param {string} text
 */
export function threadRefs(rt, threadId, text) {
  const root = (x) => rt.threads.lineage(x).at(-1);
  const ids = new Set();
  for (const m of String(text).matchAll(/#\/t\/(th_[A-Za-z0-9]+)(?:\/side\/(th_[A-Za-z0-9]+))?/g)) ids.add(m[2] ?? m[1]);
  const out = [];
  for (const id of [...ids].slice(0, 10)) {
    const t = rt.s.threads[id];
    if (!t || id === threadId || root(id) !== root(threadId)) continue;
    const what = t.kind === 'side' ? 'side thread' : t.kind === 'topic' ? 'topic thread' : 'conversation';
    out.push(`[Postbox] The person’s message links to the ${what} “${t.title}” (thread ${id}). Read it with read_conversation with thread: "${id}".`);
  }
  return out;
}

/**
 * Who a message of yours goes to: in a topic thread, the agents you @-mention, else the agent it answers with, from
 * their one session in the conversation; elsewhere, the agents you @-mention, joined if they weren’t here, else the
 * last speaker. Refuses before anything is posted: a retired fork of an agent you mention, no agent at all, or an agent whose
 * backend isn’t registered here.
 * @param {any} rt @param {any} t  the thread @param {any[]} mentioned  the personas you @-mentioned
 * @returns {{ se: any }[]}
 */
function targetsOf(rt, t, mentioned) {
  const threadId = t.id;
  const targets = [];
  const away = t.kind === 'topic';
  if (away) {
    for (const p of mentioned) targets.push({ se: sideSession(rt, t, p.id, 'you') });
    if (!targets.length) {
      // The last speaker’s agent replies, as in a conversation; before anyone has, the agent it started with.
      const p = threadPersona(rt, t);
      // Refused before sideSession, which would join an agent not yet in the conversation (#874).
      if (p) rt.placement.refuseUnregisteredSend([p]);
      const se = p && sideSession(rt, t, p.id, 'you');
      if (!se) throw httpError(409, 'No agent is in this thread. @-mention one to bring it in.');
      targets.push({ se });
    }
  }
  // Refuse before anything is posted, so a refused message doesn’t also appear in the transcript.
  const retired = mentioned.map((p) => rt.sessions.pendingIn(threadId).find((x) => x.personaId === p.id)).find((x) => x?.retiredFork);
  if (retired && !away) throw retiredError(retired);
  for (const p of away ? [] : mentioned) {
    const joined = !rt.sessions.pendingIn(threadId).some((x) => x.personaId === p.id);
    targets.push({ se: rt.ensureSession(threadId, p.id, { brief: joined ? 'You were @-mentioned into this thread.' : null }) });
  }
  if (!targets.length) {
    const members = rt.sessions.pendingIn(threadId).filter((x) => !x.retiredFork);
    const last = members.find((x) => x.id === t.lastSpeaker) ?? members[0];
    if (!last) throw httpError(409, 'No agent is in this thread. @-mention one to bring it in.');
    // The agent you reply to, as one you name (sendMessage).
    rt.placement.refuseUnregisteredSend([rt.persona(last.personaId)]);
    targets.push({ se: last });
  }
  return targets;
}
