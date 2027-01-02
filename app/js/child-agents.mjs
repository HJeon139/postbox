// Temporary agents on the page (#1614, server/children.mjs): one an agent started for a task, kept as a persona marked
// `child`. It’s in its conversation’s Agents section, under the agent that started it, and in no list of personas.

import { busy, hrefOf, S, stopSession } from './client.mjs';
import { h, timeOf } from './dom.mjs';
import { navigate, say, toast } from './ui.mjs';

/** What a session’s agent is a child of, if it is one: { by, level, topicId, … }. @param {any} se */
export const childOf = (se) => S().personas[se.personaId]?.child ?? null;

/** The personas the person keeps: not retired, and not a temporary agent. @returns {any[]} */
export const keptPersonas = () => Object.values(S().personas).filter((p) => !p.retired && !p.child);

/** What an agent sits under in the list: the agent that started it, or the one the person nested it under (#2594). @param {any} se */
export const aboveOf = (se) => childOf(se)?.by ?? se?.under ?? null;

/**
 * A conversation’s sessions with each child right after the agent that started it, and how deep it is. One whose parent
 * isn’t here is at the top, rather than gone. @param {any[]} sessions @returns {{ se: any, depth: number }[]}
 */
export function nested(sessions) {
  const ids = new Set(sessions.map((se) => se.id));
  const under = (/** @type {string | null} */ id) => sessions.filter((se) => (ids.has(aboveOf(se)) ? aboveOf(se) : null) === id);
  const walk = (/** @type {string | null} */ id, /** @type {number} */ depth) =>
    /** @type {{ se: any, depth: number }[]} */ (under(id).flatMap((se) => [{ se, depth }, ...walk(se.id, depth + 1)]));
  return walk(null, 0);
}

/**
 * That a child stays after its result, and since when it’s idle, while it is (server/child-stay.mjs), or ''. Postbox ends
 * it after a day with no turn, so the time says how long it has had none. @param {any} se @param {string} state  its words
 */
export const stayWords = (se, state) =>
  childOf(se)?.resulted && state === 'idle' ? `Idle since ${timeOf(childOf(se).idleSince).replaceAll(' ', '\u00a0')}` : ''; // a time that wraps is whole

/**
 * A child’s own Stop, on its row: it ends its task, and its parent hears. One that stays and is idle has no turn to stop,
 * so the button says End, which is what it does (paintChild). A click sends what the button said: Stop for the turn it
 * showed, which stops nothing once that turn has ended, or End. @param {string} sessionId
 */
export function childStop(sessionId) {
  const stop = (/** @type {MouseEvent} */ e) => {
    const se = S().sessions[sessionId];
    const button = /** @type {HTMLButtonElement} */ (e.currentTarget);
    if (!se) return;
    const ends = says(button) === 'End';
    const keyboard = button.matches(':focus-visible'); // a click’s focus isn’t moved
    const above = aboveOf(se); // read at the press: its record can be gone before the answer comes
    stopSession(se, null, ends ? null : button.dataset.turn || null, ends).then(
      (/** @type {any} */ r) => {
        if (ends && keyboard && r?.stopped !== false) focusRow(above);
        if (r?.ask) navigate(hrefOf(se.threadId));
        else say(r?.stopped === false ? `${se.handle} had no turn to stop.` : `${ends ? 'Ending' : 'Stopping'} ${se.handle}.`);
      },
      (/** @type {any} */ e) => toast({ title: `Couldn’t ${ends ? 'end' : 'stop'} ${se.handle}`, text: e.message, level: 'blocking' }),
    );
  };
  const button = h('button.btn.sm.ghost.child-stop.stop', { type: 'button', hidden: true, onclick: stop });
  // What it would say now, held while the pointer is on it or it has the keyboard’s focus (paintChild), is drawn once both
  // have left. The pointer is tracked by its own events: a page that repaints around it can drop :hover with the pointer
  // still there.
  const letGo = () => {
    if (button.dataset.next && !held(button)) label(button, JSON.parse(button.dataset.next));
  };
  button.addEventListener('pointerenter', () => {
    button.dataset.over = '1';
  });
  button.addEventListener('pointerleave', () => {
    delete button.dataset.over;
    letGo();
  });
  button.addEventListener('blur', () => queueMicrotask(letGo)); // once focus has gone
  return button;
}

/**
 * End takes its row away, so the keyboard’s focus on it goes to its starter’s row, not to the page: to the row itself,
 * which does nothing, so a held or second Enter doesn’t open the starter’s persona sheet as its name would.
 * @param {string | null} above  the starter’s session id
 */
function focusRow(above) {
  const row = /** @type {HTMLElement | null} */ (document.getElementById(`agent-row-${above}`)?.closest('li.agent-row') ?? null);
  if (!row) return;
  row.tabIndex = -1;
  row.focus();
}

/** Which of the two a child’s button is: Stop, a square as the composer’s is, or End, a word. @param {HTMLElement} button */
const says = (button) => (button.classList.contains('stop') ? 'Stop' : 'End');

/** Whether a child’s Stop keeps its word: the pointer is on it, or it has the keyboard’s focus, not a click’s. @param {HTMLElement} button */
const held = (button) => Boolean(button.dataset.over) || button.matches(':focus-visible');

/**
 * Sets what a child’s Stop says and does: its square or its word, its name, which is its tooltip too, and the turn a Stop
 * is for.
 * @param {HTMLButtonElement} button @param {[string, string, string]} said  its word, the agent’s handle, the turn’s id or ''
 */
function label(button, [word, handle, turn]) {
  // Only a change is drawn: a new text node under the pointer would end its hover.
  if (says(button) !== word) {
    button.classList.toggle('stop', word === 'Stop');
    button.textContent = word === 'Stop' ? '' : word;
  }
  button.setAttribute('aria-label', `${word} ${handle}`);
  button.title = `${word} ${handle}`;
  button.dataset.turn = turn;
  delete button.dataset.next;
}

/**
 * Whether Stop on an agent has a child to end, though the agent itself has no turn: one it started, or itself, when the
 * person names it or is in its thread. @param {any} se @param {boolean} named @param {string} threadId
 */
export function stopsChild(se, named, threadId) {
  const own = childOf(se);
  return Boolean(own && (named || own.topicId === threadId)) || Object.values(S().sessions).some((/** @type {any} */ x) => childOf(x)?.by === se.id);
}

/**
 * Paints a child’s place in the list, and its Stop, which it has while it’s there: one that waits can be stopped too, and
 * one that stays and is idle is ended. @param {HTMLElement} row @param {any} se @param {number} depth @param {boolean} idle  it stays, idle
 */
export function paintChild(row, se, depth, idle) {
  row.style.setProperty('--depth', String(depth));
  row.classList.toggle('child', depth > 0);
  const stop = /** @type {HTMLButtonElement} */ (row.querySelector('.child-stop'));
  stop.hidden = !childOf(se);
  /** @type {[string, string, string]} */
  const said = [idle ? 'End' : 'Stop', se.handle, !idle && busy(se) ? (se.lastTurnId ?? '') : ''];
  // Under the pointer or focus, a Stop doesn’t turn into End as its turn ends: the press it was aimed at stops nothing then.
  if (held(stop) && says(stop) !== said[0]) stop.dataset.next = JSON.stringify(said);
  else label(stop, said);
}
