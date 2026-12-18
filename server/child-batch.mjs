// Fan-out with one result (designs/architecture/child-sessions.md, “Fan-out with one result”): start_agent with `tasks`
// starts one temporary agent for each, and their parent hears once, when the last has ended. A GPT parent started 10 in
// a row, and each result cost it a turn (#2417).
//
// What each said is kept on its line until then, so a restart loses none, and the last to end sends them all, with what
// wasn’t covered first. Its line and its siblings’ are in the thread of the message their parent started them from.

import { randomUUID } from 'node:crypto';

/** @param {string} message */
const refused = (message) => ({ ok: false, message });

/** The batches still being started: an end before the last of them is started isn’t the last. @type {Set<string>} */
const starting = new Set();

/**
 * start_agent with `tasks`: one child for each, in order, with the rest of the call’s options.
 * @param {any} rt @param {string} sessionId @param {any} turn @param {Record<string, any>} args
 * @param {(args: Record<string, any>, batch: { id: string, index: number }) => Promise<{ ok: boolean, message: string, name?: string, on?: string, topicId?: string }>} startOne
 */
export async function startBatch(rt, sessionId, turn, { tasks, ...rest }, startOne) {
  if (rest.message != null) return refused('A message that waits for you goes to one agent, in `task`, since its answer goes to who wrote it.');
  if (rest.task != null) return refused('Give `task` or `tasks`, not both.');
  const list = tasks.map((/** @type {unknown} */ t) => String(t ?? '').trim());
  if (!list.length || list.some((/** @type {string} */ t) => !t)) return refused('Give each agent its task in `tasks`, none empty.');
  const id = randomUUID();
  starting.add(id);
  /** @type {string[]} */
  const names = [];
  /** @type {string[]} */
  const no = [];
  let on = '';
  let topicId = '';
  try {
    for (const [index, task] of list.entries()) {
      const one = await startOne({ ...rest, task }, { id, index });
      if (one.ok && one.name) {
        names.push(one.name);
        on ||= one.on ?? '';
        topicId ||= one.topicId ?? '';
      } else no.push(`Task ${index + 1} didn’t start: ${one.message}`);
      if (!one.ok && !names.length && index === 0) return one; // a turn that was stopped, a quota, a loop: the rest would be refused too
    }
  } finally {
    starting.delete(id);
  }
  // All may have ended while the last was being started.
  if (topicId) settleBatch(rt, { topicId, id }, sessionId, turn.threadId);
  if (!names.length) return refused(no.join(' '));
  return {
    ok: true,
    message: `Started ${names.join(', ')}, one for each task in order${on}. ${no.join(' ')}${no.length ? ' ' : ''}Their results come to you together, in one message that wakes you once they’ve all ended, so don’t wait or check: go on with your own part, or end your turn. Each leaves the room once it’s done. An @ before a name interrupts it, so name it without one.`,
  };
}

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
 * @param {{ how: string, why?: string, text: string, state: string }} end
 */
export function batchEnd(rt, child, end) {
  if (!child.batch || !child.lineId) return false;
  const { how, why, text, state } = end;
  rt.threads.patchItem(child.topicId, child.lineId, { state, held: { how, why: why ?? '', text } });
  settleBatch(rt, { topicId: child.topicId, id: child.batch.id }, child.by, child.replyTo);
  return true;
}

/**
 * Each line says how many have ended; once all have, and none is still being started, their parent hears them in one.
 * @param {any} rt @param {{ topicId: string, id: string } | null} at @param {string} [by] @param {string} [replyTo]
 */
function settleBatch(rt, at, by, replyTo) {
  if (!at) return;
  const all = linesOf(rt, at);
  const over = all.filter((/** @type {any} */ l) => l.held);
  for (const l of all) rt.threads.patchItem(at.topicId, l.id, { batch: { ...l.batch, ended: over.length, of: all.length } });
  if (over.length < all.length || starting.has(at.id) || !by) return;
  // Read before they’re cleared: an item pending its write is patched in place.
  const ends = over.map((/** @type {any} */ l) => ({ handle: l.handle, ...l.held }));
  for (const l of all) rt.threads.patchItem(at.topicId, l.id, { held: null });
  // Its parent was stopped, which its next turn says, or has gone: nobody is told.
  if (ends.some((e) => e.how === 'quiet') || !rt.store.pending.session(by)) return;
  const missed = ends.flatMap((e, i) => (e.how === 'done' ? [] : [`task ${i + 1}, ${e.handle} (${WHY(e)})`]));
  const head = missed.length
    ? `All ${all.length} agents you started together have ended. Not covered: ${missed.join('; ')}. Start those again, or do them yourself.`
    : `All ${all.length} agents you started together have finished their tasks.`;
  const each = ends.map((e, i) => `## Task ${i + 1}: ${e.handle}\n\n${e.text}`);
  rt.delivery.send({
    sessionId: by,
    threadId: replyTo,
    source: 'result',
    text: [head, ...each].join('\n\n'),
    from: ends.at(-1)?.handle,
    retryId: `batch:${at.id}`,
  });
}
