// The moves an agent in a room can make (#2594; designs/architecture/child-sessions.md, “Nesting in the Agents list”):
// under another agent, out to the top, and a temporary agent made a room agent. The server decides each
// (server/agent-nesting.mjs); what the page refuses here, it refuses with the same words.

import { aboveOf, childOf } from './child-agents.mjs';
import { api, S, sessionsOf } from './client.mjs';
import { heard } from './go-when-there.mjs';
import { confirmRemove } from './remove-from-room.mjs';
import { openMenu, say, toast } from './ui.mjs';

/**
 * Why `moving` can’t go under `target`, or null, as the server says it (agent-nesting.mjs). @param {any} moving
 * @param {any} target @returns {string | null}
 */
export function cantNest(moving, target) {
  if (moving.id === target.id) return `${moving.handle} can’t be nested under itself.`;
  if (childOf(moving)) return `${moving.handle} stays under the agent that started it. Drop it at the top to make it a room agent.`;
  if (childOf(target)) return `Can’t nest ${moving.handle} under ${target.handle}: a temporary agent leaves the room, and ${moving.handle} would go with it.`;
  for (let at = target; at; at = S().sessions[aboveOf(at)])
    if (aboveOf(at) === moving.id) return `Can’t nest ${moving.handle} under ${target.handle}, which is nested under it.`;
  return null;
}

/**
 * Asks the server to move an agent, and says what came of it once the page has heard where it went, so what paints
 * next shows it there. @param {any} se @param {string | null} under
 */
export async function move(se, under) {
  const words = movedWords(se, under); // as it stands before the move: a temporary agent isn’t one after it
  try {
    await api(`/api/sessions/${se.id}/under`, { under });
    await heard(() => aboveOf(S().sessions[se.id] ?? {}) === under);
    say(words);
  } catch (e) {
    toast({ title: `Couldn’t move ${se.handle}`, text: /** @type {Error} */ (e).message, level: 'blocking' });
  }
}

/** What the screen reader hears of a move. @param {any} se @param {string | null} under */
function movedWords(se, under) {
  if (!under) return childOf(se) ? `${se.handle} is a room agent now.` : `${se.handle} is at the top.`;
  return `${se.handle} is under ${S().sessions[under]?.handle ?? 'another agent'}.`;
}

/** Moves each agent, one after another, so their lines read in order. @param {any[]} list @param {string | null} under */
async function moveEach(list, under) {
  for (const se of list) await move(se, under);
}

/**
 * Removes each picked agent through the room’s own confirm, one after another; a Cancel ends the run. each runs after
 * each one’s remove. @param {any[]} list @param {(se: any) => void} [each]
 */
export function removeEach(list, each) {
  const [first, ...rest] = list;
  if (!first) return;
  confirmRemove(first, {
    removed: () => {
      each?.(first);
      removeEach(rest, each);
    },
  });
}

/**
 * The More menu for the picked agents: Nest under… lists the agents all of them may go under, and the top; Make room
 * agent is there when one of them is temporary. moved runs after an entry’s moves.
 * @param {string} threadId @param {any[]} picked @param {() => void} [moved]
 */
export function moreItems(threadId, picked, moved) {
  const moveAll = (/** @type {any[]} */ list, /** @type {string | null} */ under) => moveEach(list, under).then(moved);
  const targets = sessionsOf(threadId).filter((t) => picked.every((se) => !cantNest(se, t)));
  const nest = () =>
    openMenu(
      document.activeElement instanceof HTMLElement ? document.activeElement : document.body,
      [
        { heading: 'Nest under' },
        ...targets.map((t) => ({ label: t.handle, run: () => moveAll(picked, t.id) })),
        ...(picked.some((se) => se.under)
          ? [
              {
                label: 'The top of the list',
                run: () =>
                  moveAll(
                    picked.filter((se) => se.under),
                    null,
                  ),
              },
            ]
          : []),
      ],
      { label: 'Nest the selected agents under' },
    );
  const temporary = picked.filter((se) => childOf(se));
  return [
    {
      label: 'Nest under…',
      desc: targets.length ? null : 'No agent can take all of them',
      run: targets.length || picked.some((se) => se.under) ? nest : () => {},
    },
    ...(temporary.length ? [{ label: 'Make room agent', desc: 'Keeps its session and folder', run: () => moveAll(temporary, null) }] : []),
  ];
}
