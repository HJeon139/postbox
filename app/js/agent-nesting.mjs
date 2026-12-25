// Dragging agents in a room’s Members list (#2594, #2687; designs/architecture/child-sessions.md, “Nesting in the
// Agents list”): drag a row onto another agent to nest it there, or onto the zone under the list to move it out, which
// makes a temporary agent a room agent. The same by keyboard is Select’s More (member-select.mjs). The server decides
// each move (server/agent-nesting.mjs); what the page refuses here, it refuses with the same words, before the drop.

import { cantNest, move } from './agent-moves.mjs';
import { childOf } from './child-agents.mjs';
import { S } from './client.mjs';
import { h } from './dom.mjs';

/** The drag’s data type: a session’s id, which only this list reads. */
const TYPE = 'application/x-postbox-session';

/** The session being dragged, while a drag is on. @type {string | null} */
let dragging = null;

/**
 * Makes a Members list’s agents drag, and answers the zone under the rows that a drag shows, with its hint: both are
 * below the rows, so none moves under the pointer. moved runs after each move, so the list can show it.
 * @param {HTMLElement} list  its rows carry their session’s id as data-key @param {() => void} moved
 * @returns {{ zone: HTMLElement, hint: HTMLElement }}
 */
export function nestByDrag(list, moved) {
  const zone = h('div.nest-zone', { hidden: true });
  const hint = h('p.nest-hint.small', { 'aria-live': 'polite', hidden: true });
  const go = (/** @type {any} */ se, /** @type {string | null} */ under) => void move(se, under).then(moved);
  zone.ondragover = (e) => {
    if (!dragging || !zoneTakes(S().sessions[dragging])) return;
    e.preventDefault();
    zone.classList.add('drop-ok');
  };
  zone.ondragleave = () => zone.classList.remove('drop-ok');
  zone.ondrop = (e) => {
    e.preventDefault();
    zone.classList.remove('drop-ok');
    const se = S().sessions[e.dataTransfer?.getData(TYPE) ?? ''];
    if (se) go(se, null);
  };
  for (const row of /** @type {HTMLElement[]} */ ([...list.children])) if (S().sessions[row.dataset.key ?? '']) dragRow(row, { zone, hint, go });
  return { zone, hint };
}

/** Whether the top takes a dragged agent: a temporary one, which becomes a room agent there, or one nested now. @param {any} se */
const zoneTakes = (se) => Boolean(se && (childOf(se) || se.under));

/**
 * Why the drag that just ended landed on a row that refused it, or null: only a drop that lands says why, after it,
 * and the dragged row over itself says nothing. @param {DragEvent} e @param {any} moving
 */
function landedRefused(e, moving) {
  const row = /** @type {HTMLElement | null} */ (document.elementFromPoint(e.clientX, e.clientY)?.closest('li[draggable="true"]') ?? null);
  const target = S().sessions[row?.dataset.key ?? ''];
  return target && moving && target.id !== moving.id ? cantNest(moving, target) : null;
}

/**
 * A row that drags, and takes a drop: on it, the dragged agent goes under it, unless that’s refused, which the hint says.
 * @param {HTMLElement} row @param {{ zone: HTMLElement, hint: HTMLElement, go: (se: any, under: string | null) => void }} c
 */
function dragRow(row, { zone, hint, go }) {
  const id = row.dataset.key ?? '';
  row.draggable = true;
  const clear = () => row.classList.remove('drop-ok', 'drop-no');
  row.addEventListener('dragstart', (e) => {
    dragging = id;
    e.dataTransfer?.setData(TYPE, id);
    const se = S().sessions[id];
    zone.hidden = !zoneTakes(se);
    zone.textContent = childOf(se)
      ? `Drop here to make ${se.handle} a room agent: it keeps its session and folder`
      : `Drop here to move ${se?.handle} out to the top`;
  });
  row.addEventListener('dragend', (e) => {
    const no = landedRefused(e, S().sessions[id]);
    dragging = null;
    zone.hidden = true;
    hint.hidden = !no; // a refused drop keeps saying why, until the next click
    if (no) {
      hint.textContent = no;
      document.addEventListener('pointerdown', () => void (hint.hidden = true), { once: true, capture: true });
    }
  });
  row.addEventListener('dragover', (e) => {
    const moving = dragging && S().sessions[dragging];
    const target = S().sessions[id];
    if (!moving || !target || moving.id === target.id) return; // over itself: nothing to say
    const no = cantNest(moving, target);
    row.classList.toggle('drop-ok', !no);
    row.classList.toggle('drop-no', Boolean(no));
    hint.hidden = false;
    hint.textContent = no ?? `Nest ${moving.handle} under ${target.handle}: ${target.handle}’s Stop stops it too. It stays a room agent.`;
    if (!no) e.preventDefault();
  });
  row.addEventListener('dragleave', clear);
  row.addEventListener('drop', (e) => {
    e.preventDefault();
    clear();
    const se = S().sessions[e.dataTransfer?.getData(TYPE) ?? ''];
    if (se && !cantNest(se, S().sessions[id])) go(se, id);
  });
}
