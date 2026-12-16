// Temporary agents on the page (#1614, server/children.mjs): one an agent started for a task, kept as a persona marked
// `child`. It’s in its conversation’s Agents section, under the agent that started it, and in no list of personas.

import { busy, client, hrefOf, stopSession } from './client.mjs';
import { h } from './dom.mjs';
import { navigate, say, toast } from './ui.mjs';

const S = () => client.state;

/** What a session’s agent is a child of, if it is one: { by, level, topicId, … }. @param {any} se */
export const childOf = (se) => S().personas[se.personaId]?.child ?? null;

/** The personas the person keeps: not retired, and not a temporary agent. @returns {any[]} */
export const keptPersonas = () => Object.values(S().personas).filter((p) => !p.retired && !p.child);

/**
 * A conversation’s sessions with each child right after the agent that started it, and how deep it is. One whose parent
 * isn’t here is at the top, rather than gone. @param {any[]} sessions @returns {{ se: any, depth: number }[]}
 */
export function nested(sessions) {
  const ids = new Set(sessions.map((se) => se.id));
  const under = (/** @type {string | null} */ id) => sessions.filter((se) => (ids.has(childOf(se)?.by) ? childOf(se).by : null) === id);
  const walk = (/** @type {string | null} */ id, /** @type {number} */ depth) =>
    /** @type {{ se: any, depth: number }[]} */ (under(id).flatMap((se) => [{ se, depth }, ...walk(se.id, depth + 1)]));
  return walk(null, 0);
}

/** A child’s own Stop, on its row: it ends its task, and its parent hears. @param {string} sessionId */
export function childStop(sessionId) {
  const stop = () => {
    const se = S().sessions[sessionId];
    if (!se) return;
    stopSession(se).then(
      (/** @type {any} */ r) => (r?.ask ? navigate(hrefOf(se.threadId)) : say(`Stopping ${se.handle}.`)),
      (/** @type {any} */ e) => toast({ title: `Couldn’t stop ${se.handle}`, text: e.message, level: 'blocking' }),
    );
  };
  return h('button.btn.sm.ghost.child-stop', { type: 'button', hidden: true, onclick: stop }, 'Stop');
}

/** Paints a child’s place in the list, and its Stop while it works. @param {HTMLElement} row @param {any} se @param {number} depth */
export function paintChild(row, se, depth) {
  row.style.setProperty('--depth', String(depth));
  row.classList.toggle('child', depth > 0);
  const stop = /** @type {HTMLButtonElement} */ (row.querySelector('.child-stop'));
  stop.hidden = !childOf(se) || !busy(se);
  stop.setAttribute('aria-label', `Stop ${se.handle}`);
}

/** Opens a child’s thread, where its work is. @param {any} se */
export const openChild = (se) => navigate(hrefOf(childOf(se).topicId));
