// The end of a child agent (#1614; designs/architecture/child-sessions.md, “The child’s life”). It closes as soon as its
// task is done, or fails, or is stopped: its parent gets one entry that says which, its work stays on its branch, and it
// leaves the room. Whoever @-mentions it after that, or had a mention waiting, is told it’s gone and whom to ask.

import { parseMentions } from '../shared/text.mjs';
import { batchEnd } from './child-batch.mjs';
import { children, passGrants } from './child-grants.mjs';
import { answered, stillOwed } from './child-handed.mjs';
import { closeAt } from './child-places.mjs';
import { CHILDREN_AT_ONCE, firstTurnOver, listenWokenWaiting, startWaiting } from './child-queue.mjs';
import { HOLD_ENDED, recheckChild } from './child-recheck.mjs';
import { dropRecords, recordsOf } from './child-record.mjs';
import { leaveStartFolder } from './child-start-folder.mjs';
import { holdsChild, lastTurnDismissed, noteWrote, tellWaits, whyFailed } from './child-waits.mjs';
import { applyCommand, dropCommand } from './child-worktree.mjs';
import { closeOnce } from './close-once.mjs';
import { clip } from './helpers.mjs';
import { endLeft } from './kept-jobs.mjs';
import { STOP_WATCHDOG_MS } from './live-stop.mjs';
import { authorStayed } from './review-required.mjs';
import { settledWithin } from './store-retry.mjs';
import { whenWritable } from './store-wait.mjs';

/** @typedef {'done' | 'failed' | 'stopped' | 'ended' | 'quiet'} How  ended: its parent ended it; quiet: its parent was stopped or is gone, so nobody is told */

/** How long a close waits for a child’s process to exit: past the Stop’s own bound, so it only ever ends a wait that nothing else would (#2407). */
const EXIT_MS = STOP_WATCHDOG_MS * 2;

/** Postboxes starting, whose children settle only at sweepChildren (holdChildren). */
const starting = new WeakSet();

/**
 * At the start, before its passes over what’s stored: no child settles until sweepChildren, once what waited has gone on.
 * A pass that ends what held a child, its job (expireStaleJobs) or the need of its permission card (settleInterrupted), runs
 * before drainAll reopens what its cut-off turn had taken: nothing held it then, so it closed as finished, and its task
 * was dropped (#2548). @param {any} rt
 */
export const holdChildren = (rt) => void starting.add(rt);

/**
 * A child may have finished: it closes if its turn is over and nothing holds it, work it still has going or what is to
 * come for its task (child-waits.mjs, holdsChild). @param {any} rt @param {string} sessionId
 */
export function settleChild(rt, sessionId) {
  const se = rt.store.pending.session(sessionId);
  const persona = se && rt.store.pending.persona(se.personaId);
  if (persona?.child && !rt.store.writable && !rt.closing) return void whenWritable(rt, () => settleChild(rt, sessionId));
  if (starting.has(rt)) return; // the start’s sweep settles it (holdChildren)
  // One that waits for a place (child-queue.mjs) hasn’t begun its task.
  if (!persona?.child || persona.child.queued || rt.closing || rt.delivery.leaving.has(sessionId)) return;
  // Its turn, or a stopped one still exiting: its end settles it again.
  if (rt.running.busy(se.id) || rt.exiting.has(se.id)) return;
  const waits = holdsChild(rt, se, persona);
  if (waits) return tellWaits(rt, se, persona, waits);
  const failed = se.state === 'failed' || Boolean(lastTurnDismissed(rt, se)); // or the person dismissed it (#2555)
  void closeChild(rt, se, persona, failed ? 'failed' : 'done', failed ? whyFailed(rt, se, persona.child) : '');
}

/**
 * What the child said last in its own thread: its result. After a turn that only wrote, which may be its result or no more
 * than thanks, what it said before it too, and the id of its last.
 * @param {any} rt @param {any} se @param {any} child @returns {{ said: string, saidId: string | null }}
 */
function lastWords(rt, se, child) {
  const own = (/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === se.id && String(i.text ?? '').trim();
  const said = rt.store.pending.items(child.topicId).filter(own);
  const last = said.at(-1);
  const worked = said.findLast((/** @type {any} */ i) => !child.wrote?.includes(i.turnId));
  return { said: [...new Set([worked, last])].flatMap((i) => (i ? [i.text] : [])).join('\n\n'), saidId: last?.id ?? null };
}

const HOW = Object.freeze({
  done: (/** @type {string} */ name) =>
    `${name} finished the task you gave it, and has left the room. If it asks you something, take in its work, then start another agent with the answer.`,
  failed: (/** @type {string} */ name, /** @type {string} */ why) =>
    `${name} failed before it finished the task you gave it${why ? ` (${clip(why, 300)})` : ''}, and has left the room.`,
  stopped: (/** @type {string} */ name) =>
    `The person stopped ${name} before it finished the task you gave it, and it has left the room. Don’t start another for the same task unless they ask.`,
  ended: (/** @type {string} */ name) => `You ended ${name}, and it has left the room.`,
});

/** What a child that waited for a place, and was ended before one freed, adds to its end (child-queue.mjs). */
const NEVER = ` It never started: it was waiting for a place, as ${CHILDREN_AT_ONCE} temporary agents were at work on that computer.`;

/** Where its work is, for its parent. @param {{ branch: string | null, files: string[], more: number, why?: string } | null} left @param {any} place */
function workText(left, place) {
  if (!left) return '';
  if (left.why) return `\n\nPostbox couldn’t put its work away (${left.why}), so look in ${place.dir}.`;
  if (!left.branch) return '\n\nIt changed no files.';
  const files = `${left.files.join(', ')}${left.more ? `, and ${left.more} more` : ''}`;
  return [
    `\n\nIts changes are committed on the branch ${left.branch}: ${files}. They aren’t in your folder yet. To apply them, and only them:`,
    `\n\n    ${applyCommand(place)}`,
    `\n\nDon’t merge the branch: it starts from a commit of your uncommitted work. If a change doesn’t fit your files as they are now, git changes none of them and says which, so make that one by hand. Once you have what you want, delete the branch:`,
    `\n\n    ${dropCommand(place)}`,
  ].join('');
}

/**
 * Closes a child: its own children first, its process, its files, then its parent hears and it goes. A child already
 * closing isn’t closed twice: the call waits for that close to end, so a Stop that closes it waits too (stopChildren).
 * @param {any} rt @param {any} se @param {any} persona @param {How} how @param {string} [why] @returns {Promise<void>}
 */
export const closeChild = (rt, se, persona, how, why = '') => closeOnce(rt, se.id, () => close(rt, se, persona, how, why));

/** @param {any} rt @param {any} se @param {any} persona @param {How} how @param {string} why */
async function close(rt, se, persona, how, why) {
  rt.delivery.leaving.add(se.id);
  try {
    const { child } = persona;
    await stopChildren(rt, se.id);
    if (rt.running.busy(se.id) || rt.running.executionOf(se.id)) rt.stop(se.id, { silent: true, by: 'you', jobs: 'stop' });
    const exits = Promise.all([rt.running.afterExit(se.id), rt.running.processExit(se.id)]);
    if (!(await settledWithin(exits, EXIT_MS))) console.error(`@${se.handle}’s process hadn’t ended after ${EXIT_MS / 1000} s, so it leaves its room anyway.`);
    rt.remote.dropJobs([se.id]);
    await endLeft(rt, se.id); // or what it left running could still write in its folder as that goes
    const left = child.place ? await closeAt(rt, persona, `What @${se.handle} left`) : null;
    const own = await dropRecords(rt, persona, recordsOf(rt, rt.store.pending.session(se.id), persona));
    const files = (await leaveStartFolder(child.startIn)) + own;
    const work = workText(left, child.place) + files;
    // Postbox is going, or its store can’t be written: its record stays, and the next start closes it.
    if (rt.closing || !rt.store.writable || !rt.store.pending.session(se.id)) return;
    const stopped = rt.delivery.stopping.has(child.by); // its parent was stopped, maybe as it closed (stopChildren)
    if (stopped && how !== 'done') how = 'quiet';
    const source = stopped ? 'notice' : 'result'; // one that finished is read at its next turn, as a batch’s is (settleBatch)
    const { said, saidId } = lastWords(rt, se, child);
    turnAway(rt, se, child);
    const state = how === 'quiet' || how === 'ended' ? 'stopped' : how;
    const words = said ? `\n\nWhat it said last:\n\n${said}` : '\n\nIt said nothing.';
    // One that waited for a place and never started says so (child-queue.mjs).
    const head = `${HOW[/** @type {Exclude<How, 'quiet'>} */ (how)]?.(se.handle, why) ?? ''}${child.queued ? NEVER : ''}`;
    const rest = `${work}${stillOwed(rt, child)}`;
    const result = () => `${head}${words}${rest}`;
    // One of several its parent started together is told of with the rest, once the last has ended (child-batch.mjs).
    const told =
      batchEnd(rt, child, { how, why, state, head, said, saidId, rest, stopped }) ||
      how === 'quiet' ||
      !rt.store.pending.session(child.by) ||
      answered(rt, se, child, { how, said, branch: left?.branch, files: left?.why ? work : files });
    if (!told) rt.delivery.send({ sessionId: child.by, threadId: child.replyTo, source, text: result(), from: se.handle, retryId: `child:${se.id}` });
    // Its parent was stopped, and it with it: nothing wakes its parent, whose next turn says so, or it would wait for it.
    if (how === 'quiet' && rt.store.pending.session(child.by) && !rt.delivery.leaving.has(child.by))
      rt.sessions.tell(child.by, `The person stopped you, and ${se.handle} with you, before it finished the task you gave it. No result will come.${work}`);
    const conv = rt.threads.conversationToWrite(se.threadId);
    const line = { state, endedAt: Date.now(), ...(left?.branch ? { branch: left.branch } : {}) };
    // Its line is in its thread, or, for one started before 16 December 2026, in the conversation.
    if (child.lineId) rt.threads.patchItem(rt.store.pending.item(conv, child.lineId) ? conv : child.topicId, child.lineId, line);
    const by = rt.store.pending.session(child.by)?.handle ?? '';
    rt.threads.patch(conv, (/** @type {any} */ t) => ({ closed: { ...t.closed, [se.handle]: { ...t.closed?.[se.handle], by } } }));
    rt.deletePersona(persona.id);
    settleChild(rt, child.by); // its parent may be a child that only waited for it
    startWaiting(rt); // it may have held a place
  } catch (e) {
    // It’s still there, so the next Stop, Remove or stop_agent tries again.
    console.error(`Postbox couldn’t close @${se.handle}: ${/** @type {Error} */ (e)?.message ?? e}`);
  } finally {
    rt.delivery.leaving.delete(se.id);
    // A close that failed leaves it here: what its leaving was to tell, it hears itself (review-required.mjs).
    if (!rt.closing && rt.store.writable && rt.store.pending.session(se.id)) authorStayed(rt, se.id);
  }
}

/** Those whose messages a closing child never took are told, as anyone who writes to it later is. @param {any} rt @param {any} se @param {any} child */
function turnAway(rt, se, child) {
  const parent = rt.store.pending.session(child.by)?.handle ?? '';
  for (const e of rt.delivery.waiting(se.id)) {
    if (e.source !== 'mention' && e.source !== 'person') continue;
    rt.delivery.cancel(se.id, e.id);
    tellGone(rt, { threadId: e.threadId, from: e.from }, [[se.handle, { by: parent }]]);
  }
}

/**
 * Ends the children a session started, and tells no one: it was stopped, or it’s gone. While they close, the session is
 * in delivery.stopping, so what their leaving tells it waits for its next turn rather than starting one (#2545). A child
 * already closing is waited for too (closeChild), or the mark would clear before its leaving tells anyone.
 * @param {any} rt @param {string} sessionId
 */
export async function stopChildren(rt, sessionId) {
  const own = children(rt).filter(({ persona }) => persona.child.by === sessionId);
  if (!own.length) return;
  const { stopping } = rt.delivery;
  const mine = !stopping.has(sessionId);
  stopping.add(sessionId);
  try {
    await Promise.all(own.map(({ se, persona }) => closeChild(rt, se, persona, 'quiet')));
  } finally {
    if (mine) stopping.delete(sessionId);
  }
}

/**
 * The person’s Stop on an agent with no turn running: a child that waits closes, and an agent whose children are at work
 * has them stopped, since its own turn ended as it started them. @param {any} rt @param {any} se @returns {boolean}  whether there was one
 */
export function stopWaiting(rt, se) {
  const persona = rt.store.pending.persona(se.personaId);
  if (persona?.child) {
    void closeChild(rt, se, persona, 'stopped');
    return true;
  }
  if (!children(rt).some((c) => c.persona.child.by === se.id)) return false;
  void stopChildren(rt, se.id);
  return true;
}

/**
 * The person removes a child from its room: it closes as its Stop closes it, so its parent hears and its work stays.
 * Returns it, or null when the agent isn’t a child. @param {any} rt @param {string} sessionId @returns {{ handle: string } | null}
 */
export function removeChild(rt, sessionId) {
  const se = rt.store.pending.session(sessionId);
  const persona = se && rt.store.pending.persona(se.personaId);
  if (!persona?.child) return null;
  void closeChild(rt, se, persona, 'stopped');
  return { handle: se.handle };
}

/** @typedef {[string, { by: string, told?: string[] }]} Gone  a child that has left: its name, its parent, and the agents told so */

/** @param {Gone} gone */
const goneText = ([name, { by }]) =>
  `${name} was here for one task and has left the room, so it didn’t get your message.${by ? ` Ask @${by}, who started it.` : ''}`;

/**
 * Tells whoever wrote to a child that has left: an agent by an entry that wakes it, since it may wait for an answer;
 * the person by a line under their message. Its parent isn’t told: its result said so. Another agent is told once of each,
 * since one that answers “brisk-otter has left” with its name again would be woken without end.
 * @param {any} rt @param {{ threadId: string, from?: string }} message @param {Gone[]} all
 */
function tellGone(rt, { threadId, from }, all) {
  const gone = all.filter(([, g]) => from === 'you' || (g.by !== from && !g.told?.includes(from ?? '')));
  if (!gone.length) return;
  const text = gone.map(goneText).join(' ');
  const conv = rt.threads.conversationToWrite(threadId);
  const author = from && from !== 'you' ? rt.sessions.pendingIn(conv).find((/** @type {any} */ x) => x.handle === from) : null;
  if (author) {
    rt.delivery.send({ sessionId: author.id, threadId, source: 'check', text, message: { kind: 'notice', text } });
    const told = Object.fromEntries(gone.map(([name, g]) => [name, { ...g, told: [...(g.told ?? []), author.handle] }]));
    rt.threads.patch(conv, (/** @type {any} */ t) => ({ closed: { ...t.closed, ...told } }));
  } else if (from === 'you') rt.threads.addItem(threadId, { kind: 'system', variant: 'child-gone', text });
}

/**
 * A message that’s final may name children that have left: its author is told, once for the message. Only one its author
 * wrote to the room: the person’s, or a reply of an agent’s turn that wasn’t stopped.
 * @param {any} rt @param {{ threadId: string, item: any }} final
 */
function mentionsGone(rt, { threadId, item }) {
  const reply = item.kind === 'agent' && item.turnId && item.via !== 'terminal' && item.status !== 'stopped';
  if (item.kind !== 'user' && !reply) return;
  const from = reply ? item.handle : 'you';
  const closed = rt.store.pending.thread(rt.threads.conversationToWrite(threadId))?.closed;
  if (!closed) return;
  const named = parseMentions(item.text ?? '', Object.keys(closed)).filter((h) => h !== from);
  if (named.length)
    tellGone(
      rt,
      { threadId, from },
      named.map((h) => [h, closed[h]]),
    );
}

/** stop_agent: an agent ends a child of its own. @param {any} rt @param {string} sessionId @param {{ name?: string }} args */
export function stopAgent(rt, sessionId, { name } = {}) {
  const handle = String(name ?? '')
    .replace(/^@/, '')
    .toLowerCase();
  const c = children(rt).find((x) => x.se.handle === handle && x.persona.child.by === sessionId);
  if (!c) return { ok: false, message: `You have no agent called ${handle || 'that'} at work. It may have finished: its result comes to you as a message.` };
  if (rt.delivery.leaving.has(c.se.id)) return { ok: true, message: `${handle} is already ending. What it did so far comes to you as a message.` };
  void closeChild(rt, c.se, c.persona, 'ended');
  return { ok: true, message: `Ending ${handle}. What it did so far comes to you as a message.` };
}

/** The runtime’s listeners for children. @param {any} rt */
export function listenChildren(rt) {
  rt.bus.on('persona.updated', (/** @type {any} */ { persona }) => passGrants(rt, persona));
  const later = (/** @type {string} */ id) => queueMicrotask(() => settleChild(rt, id)); // once the turn’s end has settled
  rt.bus.on('item.final', (/** @type {any} */ final) => mentionsGone(rt, final));
  rt.bus.on('turn.failed', (/** @type {any} */ { se, resends }) => {
    if (!resends) later(se.id);
  });
  // What a child waited for may be over with no turn of its own: a teammate it asked ended its turn, or left; a wake it set
  // was canceled; or a card of its closed.
  const every = () => {
    children(rt).forEach((c) => void later(c.se.id));
    queueMicrotask(() => startWaiting(rt)); // a first turn may have ended, and freed a place
  };
  for (const end of ['turn.ended', 'turn.failed', 'turn.exited', 'schedule.ended', 'session.removing']) rt.bus.on(end, every);
  // A hold on it ended with no turn of its own ending: a job on its host, its quota back, a retry’s wait, or a reattach
  // (child-recheck.mjs; #2548).
  rt.bus.on(HOLD_ENDED, (/** @type {any} */ { sessionId }) => later(sessionId));
  // A need answered, or a failure Postbox can’t try again with no turn ending (turn-transient.mjs, retryNeedsPerson).
  rt.store.subscribe((/** @type {any} */ ev) => {
    const { needs } = ev.type === 'session.patch' ? ev.data.patch : {};
    if (needs === null || needs?.kind === 'failed') recheckChild(rt, ev.data.id);
  });
  rt.bus.on('process.gone', (/** @type {any} */ { sessionId }) => later(sessionId));
  // A person’s Stop on a child ends its task, but not one for a permission taken away: it goes on (goOnNarrowed). A Stop
  // by the one that closes it is already that.
  rt.bus.on('turn.exited', (/** @type {any} */ { turn }) => {
    const se = rt.store.pending.session(turn.sessionId);
    const persona = se && rt.store.pending.persona(se.personaId);
    if (!persona?.child || turn.stopReason === 'send-now' || turn.narrowed || rt.closing) return;
    // One Postbox stopped on its host, which heard nothing more from it, isn’t the person’s Stop.
    const { state, rtTurn, message } = se.remoteTurn ?? {};
    if (state === 'hung' && rtTurn === turn.id) void closeChild(rt, se, persona, 'failed', message);
    else void closeChild(rt, se, persona, 'stopped');
  });
  // Its parent goes: nobody is left to hear it.
  rt.bus.on('session.removing', (/** @type {any} */ { id }) => void stopChildren(rt, id));
}

/**
 * Before the inbox hears a turn ended: a child whose task is over starts no turn for a message that waited, such as its
 * parent’s “I started @brisk-otter”. @param {any} rt
 */
export const listenTasksOver = (rt) => {
  listenWokenWaiting(rt);
  return rt.bus.on('turn.ended', (/** @type {any} */ { turn, se }) => {
    const persona = rt.store.pending.persona(se.personaId);
    if (persona?.child) noteWrote(rt, turn, persona);
    firstTurnOver(rt, persona);
    settleChild(rt, se.id);
  });
};

/** At the start, once what waited has gone on: a child whose task ended as Postbox stopped closes now. @param {any} rt */
export function sweepChildren(rt) {
  starting.delete(rt);
  for (const { se, persona } of children(rt)) {
    if (persona.child.queued && rt.store.pending.session(persona.child.by)) continue; // it waits for a place, which follows
    if (rt.store.pending.session(persona.child.by)) settleChild(rt, se.id);
    else void closeChild(rt, se, persona, 'quiet');
  }
  startWaiting(rt);
}
