// The end of a child agent (#1614; designs/architecture/child-sessions.md, “The child’s life”). It closes as soon as its
// task is done, or fails, or is stopped, unless it stays after its result (child-stay.mjs), which closes when it’s ended:
// its parent gets one entry that says which, its work stays on its branch, and it leaves the room. Whoever @-mentions it after that, or had a mention waiting, is told it’s gone and whom to ask.

import { isChild } from './child-asks.mjs';
import { batchEnd } from './child-batch.mjs';
import { brokenDiagrams } from './child-diagrams.mjs';
import { mentionsGone, tellGone } from './child-gone.mjs';
import { children, passGrants } from './child-grants.mjs';
import { answered, stillOwed } from './child-handed.mjs';
import { closeKeeping } from './child-kept.mjs';
import { atOnceFor, firstTurnOver, listenCapRaised, listenWokenWaiting, startWaiting } from './child-queue.mjs';
import { HOLD_ENDED, recheckChild } from './child-recheck.mjs';
import { dropRecords, recordsOf } from './child-record.mjs';
import { refusedStep } from './child-refused.mjs';
import { leaveStartFolder } from './child-start-folder.mjs';
import { IDLE_OVER, idleFrom, keepOnStop, stays } from './child-stay.mjs';
import { holdsChild, lastTurnDismissed, lostTask, noteWrote, tellWaits, whyFailed } from './child-waits.mjs';
import { keptText, workText } from './child-work-text.mjs';
import { closeOnce } from './close-once.mjs';
import { clip } from './helpers.mjs';
import { endLeft } from './kept-jobs.mjs';
import { STOP_WATCHDOG_MS } from './live-stop.mjs';
import { authorStayed } from './review-required.mjs';
import { settledWithin } from './store-retry.mjs';
import { whenWritable } from './store-wait.mjs';

/**
 * @typedef {'done' | 'failed' | 'stopped' | 'ended' | 'quiet' | 'idle' | 'left' | 'withStarter'} How  ended: its parent ended it; quiet: its parent
 *   was stopped or is gone, so nobody is told; idle: one that stayed had no turn for a day; left: the person ended one that stayed;
 *   withStarter: one that stayed left with its temporary starter (child-stay.mjs)
 */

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
  const words = (/** @type {any} */ s) => lastWords(rt, s, persona.child);
  if (persona.child.resulted) return void stays(rt, se, persona, false, words); // it gave its result, and stays (#2594)
  const waits = holdsChild(rt, se, persona);
  if (waits) return tellWaits(rt, se, persona, waits);
  // Failed; or worked past a failure whose message it still owes, kept as the need (worked-past.mjs, #2646); or the person
  // dismissed it (#2555); or a restart failed its task, lost twice (#2644).
  const failed = se.state === 'failed' || se.needs?.kind === 'failed' || Boolean(lastTurnDismissed(rt, se) || lostTask(rt, se));
  if (stays(rt, se, persona, failed, words)) return;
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
  idle: (/** @type {string} */ name) => `${name} had no turn for a day after its result, so it has left the room.`,
  left: (/** @type {string} */ name) => `The person ended ${name}, after its result, and it has left the room.`,
  withStarter: (/** @type {string} */ name) => `${name} stayed after its result, and has left the room with the agent that started it.`,
});

/**
 * What a moved child left when its process was still running: its worktree as it is, with no write to it or from it,
 * since a process still running could change what a write goes through (the design’s fifth security rule).
 * @param {any} place
 */
const leftInPlace = async (place) =>
  /** @type {import('./child-work-text.mjs').Left} */ ({
    branch: place.branch,
    files: [],
    more: 0,
    why: 'its process was still running, so nothing was moved back',
  });

/**
 * How a close reads, and whether it wakes its parent. One stopped with its parent is read at the parent’s next turn. One
 * that stayed after its result wakes it only for work on its branch, since its result already did (child-stay.mjs). One
 * that stayed, leaving with its temporary starter, sends that work to it, and it goes up with what its starter leaves
 * unread (unread-left.mjs). @param {How} how @param {boolean} stopped @param {any} child
 * @param {import('./child-work-text.mjs').Left | null} left @param {boolean} withStarter  its starter is a temporary agent
 * @returns {{ how: How, source: 'notice' | 'result' }}
 */
function endOf(how, stopped, child, left, withStarter) {
  if (stopped) return { how: how === 'done' ? how : 'quiet', source: 'notice' };
  if (!child.resulted) return { how, source: 'result' };
  const source = left?.branch || left?.kept?.files.length ? 'result' : 'notice';
  if (how === 'quiet' && withStarter) return { how: 'withStarter', source };
  return { how: how === 'stopped' ? 'left' : how, source };
}

/**
 * The place its work text names, for whoever reads it. One that stayed, leaving with its temporary starter, is read by
 * the agent above that starter, whose folder is the one its starter was copied from: the starter’s own is gone with it.
 * @param {any} rt @param {any} child @returns {[any, any, string?]}  its place, `back` and starter’s name, for workText
 */
function readFrom(rt, child) {
  const by = rt.store.pending.session(child.by);
  const starter = rt.store.pending.persona(by?.personaId)?.child;
  if (!child.resulted || !starter?.place || !child.place || !rt.delivery.leaving.has(child.by)) return [child.place, child.back];
  const repo = starter.back?.repo ?? starter.place.repo;
  return [{ ...child.place, repo }, child.back ? { ...child.back, repo } : null, by.handle];
}

/** What a child that waited for a place, and was ended before one freed, adds to its end (child-queue.mjs). @param {number} atOnce */
const never = (atOnce) => ` It never started: it was waiting for a place, as ${atOnce} temporary agents were at work on that computer.`;

/**
 * Closes a child: its turn, its own children, its process, its files, then its parent hears and it goes. Its turn goes
 * first, or it would work on, and could start another agent, until the last of its own had gone (#2548). A child already
 * closing isn’t closed twice: the call waits for that close to end, so a Stop that closes it waits too (stopChildren).
 * @param {any} rt @param {any} se @param {any} persona @param {How} how @param {string} [why] @returns {Promise<void>}
 */
export const closeChild = (rt, se, persona, how, why = '') => closeOnce(rt, se.id, () => close(rt, se, persona, how, why));

/**
 * Whether the child’s turn and process have exited, waiting EXIT_MS at most: one that hasn’t leaves its room anyway.
 * @param {any} rt @param {any} se @returns {Promise<boolean>}
 */
async function exitedWithin(rt, se) {
  const exits = Promise.all([rt.running.afterExit(se.id), rt.running.processExit(se.id)]);
  const waitMs = rt.config.childExitMs ?? EXIT_MS;
  const exited = await settledWithin(exits, waitMs);
  if (!exited) console.error(`@${se.handle}’s process hadn’t ended after ${waitMs / 1000} s, so it leaves its room anyway.`);
  return exited;
}

/** @param {any} rt @param {any} se @param {any} persona @param {How} how @param {string} why */
async function close(rt, se, persona, how, why) {
  rt.delivery.leaving.add(se.id);
  try {
    const { child } = persona;
    if (rt.running.busy(se.id) || rt.running.executionOf(se.id)) rt.stop(se.id, { silent: true, by: 'you', jobs: 'stop' });
    await stopChildren(rt, se.id);
    const exited = await exitedWithin(rt, se);
    rt.remote.dropJobs([se.id]);
    await endLeft(rt, se.id); // or what it left running could still write in its folder as that goes
    const left = child.place ? await (exited || !child.back ? closeKeeping(rt, se, persona, `What @${se.handle} left`) : leftInPlace(child.place)) : null;
    const own = await dropRecords(rt, persona, recordsOf(rt, rt.store.pending.session(se.id), persona));
    const files = keptText(left?.kept, child.back) + (await leaveStartFolder(child.startIn)) + own;
    const work = workText(left, ...readFrom(rt, child)) + files;
    const { said, saidId } = lastWords(rt, se, child);
    const drawn = await brokenDiagrams(rt, said); // it can’t be told of them now, so its starter is (#2975)
    // Postbox is going, or its store can’t be written: its record stays, and the next start closes it.
    if (rt.closing || !rt.store.writable || !rt.store.pending.session(se.id)) return;
    const stopped = stoppedWith(rt, se.id, child.by);
    const { how: ending, source } = endOf(how, stopped, child, left, isChild(rt, child.by)); // one that finished is read at its next turn, as a batch’s is (settleBatch)
    how = ending;
    turnAway(rt, se, child);
    const state = ['quiet', 'ended', 'left', 'withStarter'].includes(how) ? 'stopped' : how;
    const words = said ? `\n\nWhat it said last:\n\n${said}` : '\n\nIt said nothing.';
    // One that waited for a place and never started says so (child-queue.mjs).
    const head = `${HOW[/** @type {Exclude<How, 'quiet'>} */ (how)]?.(se.handle, why) ?? ''}${child.queued ? never(atOnceFor(rt, persona)) : ''}`;
    const rest = `${said ? '' : refusedStep(rt, se)}${drawn}${work}${stillOwed(rt, child)}`;
    const result = () => `${head}${words}${rest}`;
    // One of several its parent started together is told of with the rest, once the last has ended (child-batch.mjs).
    const told =
      batchEnd(rt, child, { how, why, state, head, said, saidId, rest, stopped }) ||
      how === 'quiet' ||
      !rt.store.pending.session(child.by) ||
      answered(rt, se, child, { how, said, branch: left?.branch, files: drawn + (left?.why ? work : files) });
    if (!told) rt.delivery.send({ sessionId: child.by, threadId: child.replyTo, source, text: result(), from: se.handle, retryId: `child:${se.id}` });
    // Its parent was stopped, and it with it: nothing wakes its parent, whose next turn says so, or it would wait for it.
    if (how === 'quiet' && !child.resulted && rt.store.pending.session(child.by) && !rt.delivery.leaving.has(child.by))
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
 * in delivery.stopping with those it covers, so what their leaving tells it waits for its next turn rather than starting
 * one (#2545). A child already closing is one of them (closeChild), and one started after the Stop isn’t. Each goes as its
 * own close ends, so with two Stops the mark stays until the last (#2548). @param {any} rt @param {string} sessionId
 * @param {string | null} [by]  who stopped it, for a stop, which leaves the ones that stay in the room (keepOnStop)
 */
export async function stopChildren(rt, sessionId, by = null) {
  const all = children(rt).filter(({ persona }) => persona.child.by === sessionId);
  const own = by ? keepOnStop(rt, sessionId, all, by) : all;
  if (!own.length) return;
  const { stopping } = rt.delivery;
  const closing = stopping.get(sessionId) ?? new Set();
  stopping.set(sessionId, closing);
  for (const { se } of own) closing.add(se.id);
  await Promise.all(
    own.map(async ({ se, persona }) => {
      await closeChild(rt, se, persona, 'quiet');
      if (closing.delete(se.id) && !closing.size) stopping.delete(sessionId);
    }),
  );
}

/**
 * Whether a child closes with a Stop on its parent, one that came as it closed included, so nothing of it wakes its parent,
 * which reads it at its next turn. Not with a temporary parent: stopped, that one leaves and has no next turn, so the
 * child’s end goes to it as ever, and on to the agent above with what it left unread (unread-left.mjs).
 * @param {any} rt @param {string} id @param {string} by  its parent
 */
const stoppedWith = (rt, id, by) => Boolean(rt.delivery.stopping.get(by)?.has(id)) && !isChild(rt, by);

/**
 * The person’s Stop on an agent with no turn running: a child that waits closes, and an agent whose children are at work
 * has them stopped, since its own turn ended as it started them. One that stays after its result has no task left to
 * stop, so it’s an agent like any other here: only End on its row ends it, and not while a stopped turn of its own is
 * still exiting (#2594).
 * @param {any} rt @param {any} se @param {boolean} [end] @returns {boolean}  whether there was one
 */
export function stopWaiting(rt, se, end = false) {
  const persona = rt.store.pending.persona(se.personaId);
  const stays = Boolean(persona?.child?.resulted);
  if (persona?.child && (!stays || end)) {
    if (stays && rt.exiting.has(se.id)) return false;
    void closeChild(rt, se, persona, 'stopped');
    return true;
  }
  if (!children(rt).some((c) => c.persona.child.by === se.id)) return false;
  void stopChildren(rt, se.id, 'you');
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
  listenCapRaised(rt);
  // A hold on it ended with no turn of its own ending: a job on its host, its quota back, a retry’s wait, or a reattach
  // (child-recheck.mjs; #2548).
  rt.bus.on(HOLD_ENDED, (/** @type {any} */ { sessionId }) => later(sessionId));
  // A need answered, or a failure Postbox can’t try again with no turn ending (turn-transient.mjs, retryNeedsPerson).
  rt.store.subscribe((/** @type {any} */ ev) => {
    const { needs } = ev.type === 'session.patch' ? ev.data.patch : {};
    if (needs === null || needs?.kind === 'failed') recheckChild(rt, ev.data.id);
  });
  rt.bus.on(IDLE_OVER, (/** @type {any} */ { se, persona }) => void closeChild(rt, se, persona, 'idle'));
  rt.bus.on('turn.failed', (/** @type {any} */ { se }) => idleFrom(rt, se.id));
  rt.bus.on('turn.exited', (/** @type {any} */ { turn }) => idleFrom(rt, turn.sessionId));
  rt.bus.on('process.gone', (/** @type {any} */ { sessionId }) => later(sessionId));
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
    idleFrom(rt, se.id);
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
