// A turn’s reply in parts (segments): the part its words and steps go to now, made when the turn first needs one. A
// reply sits where it was written, and words that follow words stay together (designs/architecture/live-progress.md,
// “A reply in parts”).

import { personAsked } from './empty-reply.mjs';
import { liveStored, storedStep } from './live-buffer.mjs';
import { replyMarks } from './turn-marks.mjs';

/**
 * The id of the part the turn writes to now, made at the end of its thread if it has none.
 * @param {any} rt  the runtime @param {any} turn @param {any} se0  the session as the turn started
 */
export function replySegment(rt, turn, se0) {
  if (!turn.segment) {
    const it = rt.threads.addItem(turn.threadId, {
      kind: 'agent',
      sessionId: turn.sessionId,
      personaId: se0.personaId,
      handle: se0.handle,
      turnId: turn.id,
      text: '',
      status: 'streaming',
      activity: turn.first ? null : { steps: [...turn.steps] },
      ...replyMarks(turn),
    });
    // The text before a tool call or a block is finished; only the newest segment shows the caret.
    if (turn.lastSegment) rt.threads.patchItem(turn.threadId, turn.lastSegment, { status: 'done' });
    turn.segment = it.id;
    turn.lastSegment = turn.openSegment = it.id; // openSegment: the one still streaming, by its id (closeSegment)
    if (!turn.first) turn.first = it.id;
    if (turn.said) turn.said += '\n\n';
    rt.threads.patch(turn.threadId, { lastSpeaker: turn.sessionId });
  }
  return turn.segment;
}

/**
 * Whether a step starts the turn’s reply, when it has none yet. A lint turn that only calls tools (define_term, say) is
 * quiet: it ends as a one-line note, not a reply. A thought starts one only in a turn the person asked
 * (empty-reply.mjs, personAsked): in any other, one that only thinks posts nothing (#2531), and the thoughts before its
 * first words or step go into the reply that starts then (replySegment). @param {any} turn @param {string|null} kind
 */
export const startsReply = (turn, kind) => !turn.first && turn.kind !== 'lint' && (kind !== 'thought' || personAsked(turn));

/**
 * The part the turn’s next words go to: a new one at the end when anything was posted below the open part and they’d
 * follow a boundary, else the open one (designs/architecture/live-progress.md, “A reply in parts”).
 * @param {any} rt @param {any} turn @param {any} se0
 */
export function wordsSegment(rt, turn, se0) {
  const open = turn.segment;
  const boundary = turn.wordsIn !== open || turn.stepAfterWords;
  if (open && boundary && rt.store.pending.items(turn.threadId).at(-1)?.id !== open) rt.closeSegment(turn);
  const id = replySegment(rt, turn, se0);
  if (turn.callBefore) turn.finalFrom = turn.said.length;
  turn.callBefore = false;
  if (id !== open) moveUnplaced(rt, turn, id);
  turn.unplaced = [];
  // The part these words went to: its next words follow them there, until a step comes between.
  turn.wordsIn = id;
  turn.stepAfterWords = false;
  return id;
}

/** A tool call of the agent’s own: the reply’s next words start its final words. @param {any} turn */
export function callMade(turn) {
  turn.callBefore = true;
}

/**
 * What the agent wrote after its last tool call that words followed: the whole reply when none did. A call after the
 * last words, such as a reaction, leaves them as they are. @param {any} turn
 */
export const finalWords = (turn) => turn.said.slice(turn.finalFrom ?? 0);

/**
 * The words a reply’s next text adds, or '' while they wait. Words that are only white space start no part: a turn
 * whose only words are blank posts nothing (#2531), as one that only thinks doesn’t (turn-context.mjs). They wait on
 * the turn, and go before its next words, unless the part those would go to already has words, with no step after
 * them, where they go at once. Blank words at the turn’s end are dropped. @param {any} turn @param {string} delta
 */
export function blankWaits(turn, delta) {
  if (/\S/.test(delta)) {
    const held = turn.blank ?? '';
    turn.blank = '';
    return held + delta;
  }
  if (turn.segment && turn.wordsIn === turn.segment && !turn.stepAfterWords) return delta;
  turn.blank = (turn.blank ?? '') + delta;
  return '';
}

/**
 * A step the turn took itself: after words in its open part, it’s a boundary its next words may start a new part at.
 * A subagent’s step (one with a `who`) isn’t called here: it runs beside the agent’s writing, so the agent’s words can
 * go on mid-sentence after it. @param {any} turn
 */
export function stepTaken(turn) {
  if (turn.segment && turn.wordsIn === turn.segment) turn.stepAfterWords = true;
}

/**
 * Where a new step of the agent’s own shows: the part it writes in now, after that part’s words so far. A step taken
 * once something was posted below that part waits for the next one: the words it leads to start a part at the end
 * (wordsSegment), and the step moves there, before them (moveUnplaced). With no more words, it stays where it is.
 * `part` is left out for the first part, which holds every step.
 * @param {any} rt @param {any} turn @param {string} id  the step’s id
 */
export function placeStep(rt, turn, id) {
  const part = turn.lastSegment ?? turn.first;
  if (part && rt.store.pending.items(turn.threadId).at(-1)?.id !== part) (turn.unplaced ??= []).push(id);
  return { ...(part && part !== turn.first ? { part } : {}), at: turn.partWords[part] ?? 0 };
}

/** The steps that waited for a new part move to it, before its words. @param {any} rt @param {any} turn @param {string} part */
function moveUnplaced(rt, turn, part) {
  for (const id of turn.unplaced ?? []) {
    const i = turn.steps.findIndex((s) => s.id === id);
    if (i < 0) continue;
    turn.steps[i] = { ...turn.steps[i], part, at: 0 };
    // The reducer makes a step of a patch for one the reply doesn’t hold, so a step the store doesn’t hold yet (it’s
    // still in the live buffer) goes whole: patched with these fields alone it was a step with no label, which a crash
    // before its commit point left for good, and the page couldn’t draw (#2091).
    const held = rt.store.pending.item(turn.threadId, turn.first)?.activity?.steps?.some((/** @type {any} */ s) => s.id === id);
    const activityStep = held ? { id, part, at: 0 } : storedStep(turn.steps[i]);
    rt.store.emit('item.patch', { threadId: turn.threadId, id: turn.first, activityStep });
    liveStored(turn, turn.first, { id, part, at: 0 });
  }
}
