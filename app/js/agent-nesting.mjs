// Moving agents in a room’s Agents list (#2594; designs/architecture/child-sessions.md, “Nesting in the Agents list”):
// drag a row onto another agent to nest it there, or onto the zone under the list to move it out, which makes a temporary
// agent a room agent. Select turns on checkboxes and a bar of one row, Stop, Remove and More, whose menu has Nest
// under… and Make room agent: the same moves by keyboard, for one agent or several. The server decides each move
// (server/agent-nesting.mjs); what the page refuses here, it refuses with the same words, before the drop.

import { aboveOf, childOf } from './child-agents.mjs';
import { api, S, sessionsOf, stopSession } from './client.mjs';
import { h } from './dom.mjs';
import { confirmRemove } from './remove-from-room.mjs';
import { openMenu, say, toast } from './ui.mjs';

/** The drag’s data type: a session’s id, which only this list reads. */
const TYPE = 'application/x-postbox-session';

/** Each room’s selection: whether it’s on, the agents picked, and the last one clicked, for shift-click. @type {Map<string, { on: boolean, picked: Set<string>, last: string | null }>} */
const rooms = new Map();
const selectionOf = (/** @type {string} */ threadId) => {
  if (!rooms.has(threadId)) rooms.set(threadId, { on: false, picked: new Set(), last: null });
  return /** @type {{ on: boolean, picked: Set<string>, last: string | null }} */ (rooms.get(threadId));
};

/** Each room’s controls, for its rows. @type {Map<string, { bar: HTMLElement, zone: HTMLElement, hint: HTMLElement }>} */
const controlsOf = new Map();

/** The session being dragged, while a drag is on. @type {string | null} */
let dragging = null;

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

/** A room’s Agents section is gone: its controls go, and nothing keeps it. @param {string} threadId */
export function dropNesting(threadId) {
  controlsOf.delete(threadId);
}

/** Asks the server to move an agent, and says what came of it. @param {any} se @param {string | null} under */
async function move(se, under) {
  try {
    await api(`/api/sessions/${se.id}/under`, { under });
    say(movedWords(se, under));
  } catch (e) {
    toast({ title: `Couldn’t move ${se.handle}`, text: /** @type {Error} */ (e).message, level: 'blocking' });
  }
}

/** What the screen reader hears of a move. @param {any} se @param {string | null} under */
function movedWords(se, under) {
  if (!under) return childOf(se) ? `${se.handle} is a room agent now.` : `${se.handle} is at the top.`;
  return `${se.handle} is under ${S().sessions[under]?.handle ?? 'another agent'}.`;
}

/**
 * The Agents heading’s Select button, the bar it shows, and the zone under the rows that a drag shows, with its hint: both
 * are below the rows, so none moves under the pointer. repaint paints the list again, for its checkboxes.
 * @param {string} threadId @param {() => void} repaint
 * @returns {{ button: HTMLElement, bar: HTMLElement, zone: HTMLElement, hint: HTMLElement }}
 */
export function nestingControls(threadId, repaint) {
  const sel = selectionOf(threadId);
  const button = h('button.btn.sm', { type: 'button', 'aria-pressed': 'false' }, 'Select');
  const count = h('span.nest-count', { 'aria-live': 'polite' });
  const more = h('button.btn.sm', { type: 'button', 'aria-haspopup': 'menu' }, 'More');
  const stop = h('button.btn.sm', { type: 'button' }, 'Stop');
  const remove = h('button.btn.sm', { type: 'button' }, 'Remove');
  const bar = h('div.nest-bar', { role: 'toolbar', 'aria-label': 'Selected agents', hidden: true }, count, stop, remove, more);
  const zone = h('div.nest-zone', { hidden: true });
  const hint = h('p.nest-hint.small', { 'aria-live': 'polite', hidden: true });
  const picked = () => [...sel.picked].map((id) => S().sessions[id]).filter(Boolean);
  const paintBar = () => {
    bar.hidden = !sel.on;
    button.textContent = sel.on ? 'Done' : 'Select';
    button.setAttribute('aria-pressed', String(sel.on));
    const n = picked().length;
    // The number alone fits the bar’s one row at the sidebar’s width; a screen reader hears “2 selected”.
    count.replaceChildren(String(n), h('span.sr-only', ' selected'));
    for (const b of [stop, remove, more]) /** @type {HTMLButtonElement} */ (b).disabled = !n;
  };
  button.onclick = () => {
    sel.on = !sel.on;
    if (!sel.on) sel.picked.clear();
    paintBar();
    repaint();
  };
  stop.onclick = () => {
    for (const se of picked()) void stopSession(se).catch((e) => toast({ title: `Couldn’t stop ${se.handle}`, text: e.message, level: 'blocking' }));
  };
  remove.onclick = () => removeEach(picked());
  more.onclick = () => openMenu(more, moreItems(threadId, picked()), { label: 'More for the selected agents' });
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
    if (se) void move(se, null);
  };
  /** @type {any} */ (bar).paint = paintBar;
  paintBar();
  controlsOf.set(threadId, { bar, zone, hint });
  return { button, bar, zone, hint };
}

/** Moves each agent, one after another, so their lines read in order. @param {any[]} list @param {string | null} under */
async function moveAll(list, under) {
  for (const se of list) await move(se, under);
}

/** Whether the top takes a dragged agent: a temporary one, which becomes a room agent there, or one nested now. @param {any} se */
const zoneTakes = (se) => Boolean(se && (childOf(se) || se.under));

/** Removes each picked agent through the room’s own confirm, one after another; a Cancel ends the run. @param {any[]} list */
function removeEach(list) {
  const [first, ...rest] = list;
  if (first) confirmRemove(first, { removed: () => removeEach(rest) });
}

/**
 * The More menu for the picked agents: Nest under… lists the agents all of them may go under, and the top; Make room
 * agent is there when one of them is temporary. @param {string} threadId @param {any[]} picked
 */
function moreItems(threadId, picked) {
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

/**
 * Paints a row’s part in moving agents: its checkbox while selecting, and the drag that nests it. Made once per row,
 * then kept up to date. @param {HTMLElement} row @param {any} se
 */
export function paintNesting(row, se) {
  const controls = controlsOf.get(se.threadId);
  if (!controls) return;
  const sel = selectionOf(se.threadId);
  for (const id of sel.picked) if (!S().sessions[id]) sel.picked.delete(id); // one that left the room
  let box = /** @type {HTMLInputElement | null} */ (row.querySelector('.nest-pick'));
  if (!box) {
    box = /** @type {HTMLInputElement} */ (h('input.nest-pick', { type: 'checkbox' }));
    box.addEventListener('click', (e) => pick(se.threadId, se.id, /** @type {MouseEvent} */ (e), controls.bar));
    // The grip says the row drags; the checkbox comes first while selecting.
    row.querySelector('.agent-line')?.prepend(box, h('span.nest-grip', { 'aria-hidden': 'true', title: 'Drag to nest under another agent' }, '⠿'));
    dragRow(row, se.id, controls);
  }
  box.hidden = !sel.on;
  box.checked = sel.picked.has(se.id);
  box.setAttribute('aria-label', `Select ${se.handle}`);
}

/** A checkbox clicked: shift picks the run from the last one clicked, as lists do. @param {string} threadId @param {string} id @param {MouseEvent} e @param {HTMLElement} bar */
function pick(threadId, id, e, bar) {
  const sel = selectionOf(threadId);
  const on = /** @type {HTMLInputElement} */ (e.currentTarget).checked;
  const rows = [...(bar.parentElement?.querySelectorAll('.nest-pick') ?? [])];
  const ids = rows.map((b) => /** @type {HTMLElement} */ (b).closest('li.agent-row')?.querySelector('[data-session]')?.getAttribute('data-session'));
  const from = sel.last ? ids.indexOf(sel.last) : -1;
  const to = ids.indexOf(id);
  const run = e.shiftKey && from >= 0 && to >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
  for (const x of run) if (x) on ? sel.picked.add(x) : sel.picked.delete(x);
  sel.last = id;
  for (const b of rows) /** @type {HTMLInputElement} */ (b).checked = sel.picked.has(ids[rows.indexOf(b)] ?? '');
  /** @type {any} */ (bar).paint?.();
}

/**
 * Why the drag that just ended landed on a row that refused it, or null: only a drop that lands says why, after it,
 * and the dragged row over itself says nothing. @param {DragEvent} e @param {any} moving
 */
function landedRefused(e, moving) {
  const row = /** @type {HTMLElement | null} */ (document.elementFromPoint(e.clientX, e.clientY)?.closest('li.agent-row') ?? null);
  const target = row?.dataset.nestId ? S().sessions[row.dataset.nestId] : null;
  return target && moving && target.id !== moving.id ? cantNest(moving, target) : null;
}

/** A row that drags, and takes a drop: on it, the dragged agent goes under it, unless that’s refused, which the hint says. @param {HTMLElement} row @param {string} id @param {{ zone: HTMLElement, hint: HTMLElement }} c */
function dragRow(row, id, { zone, hint }) {
  row.draggable = true;
  row.dataset.nestId = id;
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
    if (se && !cantNest(se, S().sessions[id])) void move(se, id);
  });
}
