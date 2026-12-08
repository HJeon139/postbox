// Item changes in the shared reducer. Their events are declared in state.mjs.

import { notePatched, noteReplaced, noteTurn, positionOf } from './item-index.mjs';
import { appendField, assignFields, setField } from './state-writes.mjs';
import { foldedStep } from './step-fold.mjs';

/** Calls f with the item an event names, if it's there, its list and its place. */
export const withItem = (s, d, f) => {
  const list = s.items[d.threadId];
  const p = list ? positionOf(list, d.id) : -1; // O(1), through the index (shared/item-index.mjs, #712b)
  if (p >= 0) f(list[p], list, p);
};

// An item brought to the newest point (#49, #92): a stub takes its old place, and the item itself, with its id, goes
// last, so whatever names it (an answer, a needs-you, an app) still finds the one live copy.
export function moveItem(s, d) {
  const list = s.items[d.threadId];
  const i = list ? positionOf(list, d.id) : -1;
  if (i < 0) return;
  const it = list[i];
  setField(list, i, d.stub);
  noteReplaced(list, i);
  // The stub is indexed under a turn of its own, as noteReplaced tells the id index (#2113). No stub carries one today
  // (carriedList in shared/work.mjs gives it workTurn), but the turn index’s random test found the case, and the call
  // keeps the index exact for any stub. The item’s old turn keeps this position, which fails the read check and is skipped.
  noteTurn(list, i);
  appendField(list, assignFields(it, d.patch));
}

/**
 * Apply an ordinary item patch, or one activity step without repeating its accumulated list (#452), or fold a finished
 * turn's steps to what it keeps (shared/step-fold.mjs).
 */
export function applyItemPatch(item, data, list, p) {
  if (data.foldSteps && item.activity?.steps) setField(item, 'activity', { ...item.activity, steps: item.activity.steps.map(foldedStep) });
  if (data.activityStep) {
    const steps = (item.activity ?? setField(item, 'activity', { steps: [] })).steps;
    const index = steps.findIndex((step) => step.id === data.activityStep.id);
    if (index < 0) appendField(steps, data.activityStep);
    else setField(steps, index, { ...steps[index], ...data.activityStep });
  }
  if (data.patch) {
    assignFields(item, data.patch);
    // A patch that sets turnId or reactions tells their index (#2113), as a move tells the id index.
    notePatched(list, p, data.patch);
  }
}
