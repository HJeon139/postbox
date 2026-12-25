// What start_agent answers (#1614; designs/architecture/child-sessions.md, “What an agent sees”): the child’s name, where
// it runs and works, where its result goes, whether it waits for a place, and the parent’s other children at work.

import { modelName } from '../shared/agent-facts.mjs';
import { isChild } from './child-asks.mjs';
import { goesText } from './child-batch.mjs';
import { children } from './child-grants.mjs';
import { fromPerson } from './child-handed.mjs';
import { harnessName } from './child-harness.mjs';
import { leavesText } from './child-stay.mjs';

/**
 * The other children an agent has at work, for the answer to a start, or ''. Nothing reminded one of them: in a room on 16
 * December 2026, an agent started ten in seven minutes for the same two commands, one for each new commit, and ended none of
 * those whose commit it had replaced. @param {any} rt @param {string} by  its session @param {string} started  the new one’s
 */
function alsoAtWork(rt, by, started) {
  const others = children(rt).flatMap(({ se, persona }) =>
    persona.child.by === by && se.id !== started && !rt.delivery.leaving.has(se.id) ? [se.handle] : [],
  );
  return others.length ? ` Also at work for you: ${others.join(', ')}. End one whose work is out of date with stop_agent.` : '';
}

/**
 * That a child waits for a place, and behind how many (child-queue.mjs), or ''. @param {number | null} ahead
 * @param {number} atOnce  the most at once on its computer
 */
const waitsText = (ahead, atOnce) =>
  ahead === null
    ? ''
    : ` It starts once a place frees: ${atOnce} temporary agents are at work on that computer, the most at once${ahead ? `, and ${ahead} more wait before it` : ''}.`;

/**
 * What start_agent answers: the child’s name, where it runs and works, and where its result goes. One of a batch gives its
 * parts, which the batch’s answer puts together for all of them (child-batch.mjs). @param {any} rt @param {any} o
 */
export function startedAnswer(
  rt,
  { name, backend, model, picked = '', place, here, entry, se, child, batch, threadId, home, goes, ahead, atOnce, computer, stay, elsewhere = '' },
) {
  const on = `, on ${harnessName(backend)} with ${modelName(backend, model)}${computer ? `, on ${computer}` : ''}${picked}`;
  if (batch) return { ok: true, message: '', name, on, place, here, waits: ahead !== null, atOnce, elsewhere, topicId: threadId, replyTo: home, goes };
  const where = place
    ? `It works in its own copy of your folder, as it is now, on the branch ${place.branch}${computer ? ', which comes back to your repository' : ''}.${place.without ? ` The copy leaves out what is a repository of its own: ${place.without.join(', ')}.` : ''}`
    : `${here ? 'It works in your folder' : 'Your folder isn’t in a git repository, so it works in it too'}, beside you: don’t change the same files.`;
  return {
    ok: true,
    message: `Started ${name} on it${on}.${goesText(goes, 'It works', 'its')} ${where} ${entry ? `Its answer goes to ${fromPerson(entry) ? 'the person' : entry.from}, not to you, unless it changes files or fails. Don’t wait or check` : 'Its result comes to you as a message and wakes you, so don’t wait or check'}: go on with your own part, or end your turn. ${leavesText(stay, isChild(rt, se.id))} An @ before its name interrupts it, so name it without one.${waitsText(ahead, atOnce)}${ahead === null ? '' : elsewhere}${alsoAtWork(rt, se.id, child.id)}`,
  };
}
