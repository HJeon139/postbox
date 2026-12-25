// Fan-out with one result (designs/architecture/child-sessions.md, “Fan-out with one result”): start_agent with `tasks`
// starts one temporary agent for each, and their parent hears once, when the last has ended. A GPT parent started 10 in
// a row, and each result cost it a turn (#2417).
//
// What each said is kept on its line until then, so a restart loses none, and the last to end sends them all, with what
// wasn’t covered first. Its line and its siblings’ are in the thread of the message their parent started them from.

import { randomUUID } from 'node:crypto';
import { SENDING } from '../shared/limits.mjs';
import { partEnd } from '../shared/text-parts.mjs';

/** @param {string} message */
const refused = (message) => ({ ok: false, message });

/** @typedef {{ name: string, on: string, place: { branch: string, without?: string[] } | null, here: boolean, waits: boolean, atOnce: number, elsewhere?: string, replyTo?: string, goes?: { threadId: string, main: boolean } | null }} Member */

/**
 * Where work its parent named a thread for goes (#2575), or ''. @param {{ threadId: string, main: boolean } | null} goes
 * @param {string} works  ‘It works’ or ‘They work’ @param {string} its
 */
export const goesText = (goes, works, its) =>
  goes ? ` ${works} in the topic thread ${goes.threadId}, and ${its} result wakes you ${goes.main ? 'in the conversation' : 'there'}.` : '';

/** Where the agents of a batch work, each on its own branch when it has a copy of its parent’s folder. @param {Member[]} all */
function whereOf(all) {
  const copies = all.filter((m) => m.place);
  if (!copies.length)
    return all[0].here
      ? 'They work in your folder, beside you: don’t change the same files.'
      : 'Your folder isn’t in a git repository, so they work in it too, beside you: don’t change the same files.';
  const without = copies[0].place?.without;
  return `Each works in its own copy of your folder, as it is now, on its own branch: ${copies.map((m) => `${m.name} on ${m.place?.branch}`).join(', ')}.${without ? ` The copies leave out what is a repository of its own: ${without.join(', ')}.` : ''}`;
}

/** How many of a batch wait for a place on their computer (child-queue.mjs), or ''. @param {Member[]} all */
function waitOf(all) {
  const n = all.filter((m) => m.waits).length;
  if (!n) return '';
  const ALL = { 1: 'It waits', 2: 'Both of them wait' };
  const who = n < all.length ? `${n} of them wait${n === 1 ? 's' : ''}` : (ALL[/** @type {1 | 2} */ (n)] ?? 'All of them wait');
  return ` ${who} for a place: ${all[0].atOnce} temporary agents are at work on that computer, the most at once, and each starts once one frees.${all.find((m) => m.waits)?.elsewhere ?? ''}`;
}

/** The batches still being started: an end before the last of them is started isn’t the last. @type {Set<string>} */
const starting = new Set();

/**
 * start_agent with `tasks`: one child for each, in order, with the rest of the call’s options.
 * @param {any} rt @param {string} sessionId @param {any} turn @param {Record<string, any>} args
 * @param {(args: Record<string, any>, batch: { id: string, index: number, tasks: number }) => Promise<{ ok: boolean, message: string, topicId?: string } & Partial<Member>>} startOne
 */
export async function startBatch(rt, sessionId, turn, { tasks, ...rest }, startOne) {
  if (rest.message != null) return refused('A message that waits for you goes to one agent, in `task`, since its answer goes to who wrote it.');
  if (rest.task != null) return refused('Give `task` or `tasks`, not both.');
  if (rest.stay === true) return refused('`stay` takes one `task`: agents started with `tasks` leave once they’re done.'); // #2594
  const list = tasks.map((/** @type {unknown} */ t) => String(t ?? '').trim());
  if (!list.length || list.some((/** @type {string} */ t) => !t)) return refused('Give each agent its task in `tasks`, none empty.');
  const id = randomUUID();
  starting.add(id);
  /** @type {Member[]} */
  const started = [];
  /** @type {string[]} */
  const no = [];
  let topicId = '';
  try {
    for (const [index, task] of list.entries()) {
      const one = await startOne({ ...rest, task }, { id, index, tasks: list.length });
      if (one.ok && one.name) {
        started.push(/** @type {Member} */ (one));
        topicId ||= one.topicId ?? '';
      } else no.push(`Task ${index + 1} didn’t start: ${one.message}`);
      if (!one.ok && !started.length && index === 0) return one; // a turn that was stopped, a quota, a loop: the rest would be refused too
    }
  } finally {
    starting.delete(id);
  }
  // All may have ended while the last was being started.
  if (topicId) settleBatch(rt, { topicId, id }, sessionId, started[0]?.replyTo ?? turn.threadId); // where their work lives (#2575)
  if (!started.length) return refused(no.join(' '));
  const names = started.map((m) => m.name).join(', ');
  return {
    ok: true,
    message: `Started ${names}, one for each task in order${onOf(started)}.${goesText(started[0].goes ?? null, 'They work', 'their')} ${whereOf(started)}${waitOf(started)} ${no.join(' ')}${no.length ? ' ' : ''}Their results come to you together, in one message that wakes you once they’ve all ended, so don’t wait or check: go on with your own part, or end your turn. Each leaves the room once it’s done. An @ before a name interrupts it, so name it without one.`,
  };
}

/**
 * What each of a batch’s agents runs on: once, when they all run alike; else each by name, as the picker may pick each
 * one differently (child-pick.mjs). @param {Member[]} started
 */
const onOf = (started) => (started.every((m) => m.on === started[0].on) ? started[0].on : `: ${started.map((m) => `${m.name}${m.on}`).join('; ')}`);

/** A batch’s lines, in the order of their tasks. @param {any} rt @param {{ topicId: string, id: string }} at */
const linesOf = (rt, { topicId, id }) =>
  rt.store.pending
    .items(topicId)
    .filter((/** @type {any} */ i) => i.variant === 'child' && i.batch?.id === id)
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.batch.index - b.batch.index);

/** Why a task wasn’t covered, from how its agent ended. @param {any} end */
const WHY = (/** @type {any} */ end) =>
  ({ failed: `failed${end.why ? `: ${end.why}` : ''}`, stopped: 'stopped by the person', ended: 'ended by you', quiet: 'stopped with you' })[end.how] ??
  end.how;

/**
 * A child of a batch has ended: what its parent would have heard is kept on its line, and the last to end sends them all.
 * True when it’s one of a batch, so nothing else is sent. @param {any} rt @param {any} child  its record
 * @param {{ how: string, why?: string, state: string, head: string, said: string, saidId: string | null, rest: string, stopped?: boolean }} end
 *   head: how it ended; said: its last words, from the item saidId; rest: where its work is; stopped: it closed with a
 *   Stop on its parent (child-close.mjs, stoppedWith)
 */
export function batchEnd(rt, child, end) {
  if (!child.batch || !child.lineId) return false;
  const { state, why, ...held } = end;
  rt.threads.patchItem(child.topicId, child.lineId, { state, held: { ...held, why: why ?? '' } });
  settleBatch(rt, { topicId: child.topicId, id: child.batch.id }, child.by, child.replyTo);
  return true;
}

/**
 * One agent’s part of the result. Its words are cut to its share of one message, with where the rest is, so ten long
 * results don’t make a prompt a harness can’t take: an argument past 128 KiB is refused on Linux.
 * @param {any} e @param {number} share
 */
function partOf(e, share) {
  const { said, saidId } = e;
  const cut = said.length > share ? `${said.slice(0, partEnd(said, share))}… (cut${saidId ? `; read_message { id: "${saidId}" } has the rest` : ''})` : said;
  return `${e.head}${said ? `\n\nWhat it said last:\n\n${cut}` : '\n\nIt said nothing.'}${e.rest}`;
}

/**
 * Each line says how many have ended; once all have, and none is still being started, their parent hears them in one.
 * Its parent stopped, it hears what had ended before, without being woken; gone, nobody is told.
 * @param {any} rt @param {{ topicId: string, id: string } | null} at @param {string} [by] @param {string} [replyTo]
 */
function settleBatch(rt, at, by, replyTo) {
  if (!at) return;
  const all = linesOf(rt, at);
  const over = all.filter((/** @type {any} */ l) => l.held);
  for (const l of all) rt.threads.patchItem(at.topicId, l.id, { batch: { ...l.batch, ended: over.length, of: all.length } });
  if (over.length < all.length || starting.has(at.id) || !by) return;
  // Read before they’re cleared: an item pending its write is patched in place.
  const ends = over.map((/** @type {any} */ l) => ({ handle: l.handle, task: l.batch.index + 1, ...l.held }));
  for (const l of all) rt.threads.patchItem(at.topicId, l.id, { held: null });
  const told = ends.filter((e) => e.how !== 'quiet');
  if (!told.length || !rt.store.pending.session(by)) return;
  const tasks = all[0]?.batch.tasks ?? all.length;
  const started = new Set(ends.map((e) => e.task));
  const never = Array.from({ length: tasks }, (_, i) => i + 1).filter((i) => !started.has(i));
  const missed = [
    ...ends.flatMap((e) => (e.how === 'done' ? [] : [`task ${e.task}, ${e.handle} (${WHY(e)})`])),
    ...never.map((i) => `task ${i} (it didn’t start)`),
  ];
  const head = missed.length
    ? `All ${tasks} agents you started together have ended. Not covered: ${missed.join('; ')}. Start those again, or do them yourself.`
    : `All ${tasks} agents you started together have finished their tasks.`;
  const share = Math.floor(SENDING.message / told.length);
  const each = told.map((e) => `## Task ${e.task}: ${e.handle}\n\n${partOf(e, share)}`);
  rt.delivery.send({
    sessionId: by,
    threadId: replyTo,
    // The person stopped its parent: it reads these at its next turn, and isn’t woken for them.
    source: ends.some((e) => e.stopped) ? 'notice' : 'result',
    text: [head, ...each].join('\n\n'),
    from: told.at(-1)?.handle,
    retryId: `batch:${at.id}`,
  });
}
