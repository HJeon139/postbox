// A save that narrows what a running Claude Code process may do asks the person first (#2156, the owner’s decision of
// 10 December 2026, UTC; designs/architecture/background-processes.md, “A narrowed grant asks the person first”).
// Before a save the next turn’s arguments are built from (the persona, the conversation’s rules, its folders), each
// session it reaches whose process ran on past its turn is checked: the arguments a turn would start with after the save
// are compared with the process’s own (claude-grant.mjs). If any narrows, the save is refused with `code: 'narrows'`
// and a message that names the work it would stop, and the page asks. Confirmed, the save goes through and each such
// process ends as Stop ends it, with Stop’s record of its jobs. With no process running work, nothing is asked.

import { narrows } from './adapters/claude-grant.mjs';
import { clipText, httpError } from './helpers.mjs';
import { probeContext } from './live-admit.mjs';
import { processJobs } from './live-stop.mjs';

/** The work a process runs, in words: its jobs, and what else holds it open. @param {any} rt @param {string} sessionId @param {any} execution */
function workOf(rt, sessionId, execution) {
  const held = execution.control.holding?.() ?? { subagents: 0, looping: false };
  return [
    ...processJobs(rt, sessionId).map((/** @type {any} */ j) => clipText(String(j.label ?? j.command ?? 'a background job'), 80)),
    ...(held.subagents ? [held.subagents === 1 ? 'a background subagent' : `${held.subagents} background subagents`] : []),
    ...(held.looping ? ['a /loop'] : []),
  ];
}

/**
 * Checks a save before it’s made. `change` edits a turn’s context as the save would (its persona, rules or folders).
 * Returns what to run once the save is made: nothing, or, confirmed, the Stop of each process it narrows.
 * @param {any} rt @param {string[]} sessionIds @param {(ctx: any) => void} change @param {boolean} confirmed
 */
export function guardNarrowing(rt, sessionIds, change, confirmed) {
  const hits = [];
  for (const id of sessionIds) {
    const execution = rt.running.executionOf(id);
    const se = rt.store.pending.session(id) ?? rt.s.sessions[id];
    if (!se || !execution?.outlived || execution.retiring || typeof execution.control.grant !== 'function') continue;
    const ctx = probeContext(rt, se, execution);
    change(ctx);
    const { now, next } = execution.control.grant(rt.s.sessions[id] ?? se, ctx);
    if (narrows(now, next)) hits.push({ id, handle: se.handle, where: rt.store.pending.thread(se.threadId)?.title ?? '', work: workOf(rt, id, execution) });
  }
  if (!hits.length) return () => {};
  if (!confirmed) {
    const said = hits.map((h) => `@${h.handle}’s running work${h.where ? ` in ‘${h.where}’` : ''}${h.work.length ? `: ${h.work.join(', ')}` : ''}`);
    throw Object.assign(httpError(409, `Saving this stops ${said.join('; and ')}.`), { code: 'narrows' });
  }
  return () => {
    for (const h of hits) rt.stop(h.id, { by: 'you', jobs: 'stop' });
  };
}

/**
 * PATCH /api/personas/:id: the persona’s save, asked first when it narrows a running process of any of its sessions.
 * @param {any} rt @param {string} id @param {any} body
 */
export function updatePersonaGuarded(rt, id, body) {
  const { confirmStop, ...asked } = body ?? {};
  // Checked first, and compared as it would be stored (a retired mode is saved as Auto): an invalid save fails here,
  // before anything is asked.
  const patch = rt.personas.checked(id, asked);
  const sessions = Object.values(rt.store.pending.sessions()).filter((/** @type {any} */ se) => se.personaId === id);
  const after = guardNarrowing(
    rt,
    sessions.map((/** @type {any} */ se) => se.id),
    (ctx) => {
      ctx.persona = { ...ctx.persona, ...patch };
    },
    confirmStop === true,
  );
  const saved = rt.updatePersona(id, patch);
  after();
  return saved;
}
