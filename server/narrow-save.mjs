// A save that narrows what a running Claude Code process may do asks the person first (#2156, the owner’s decision of
// 10 December 2026, UTC; designs/architecture/background-processes.md, “A narrowed grant asks the person first”).
// Before a save the next turn’s arguments are built from (the persona, the conversation’s rules, its folders), each
// session it reaches whose process runs work is checked: one that ran on past its turn, or one in its first turn with
// work listed, which would run on past it. The save asks if it narrows the grant, before it against after it, and what
// it leaves narrows the process’s own (claude-grant.mjs); a save that changes no grant asks nothing, even while the
// process runs on a grant an earlier save narrowed. If any narrows, the save is refused with `code: 'narrows'`
// and a message that names the work it would stop, and the page asks. Confirmed, the save goes through and each such
// process ends as Stop ends it, with Stop’s record of its jobs. With no process running work, nothing is asked.

import { narrows } from './adapters/claude-grant.mjs';
import { addDirsOf, childrenOf, rulesOf, savedFor, under } from './child-grants.mjs';
import { goOnNarrowed } from './child-waits.mjs';
import { clipText, httpError } from './helpers.mjs';
import { probeContext } from './live-admit.mjs';
import { processJobs } from './live-stop.mjs';

/** The work a process runs, in words: its jobs, and what else holds it open. @param {any} rt @param {string} sessionId @param {any} execution */
function workOf(rt, sessionId, execution) {
  const held = execution.control.holding?.() ?? { subagents: 0, looping: false, owed: 0 };
  return [
    ...processJobs(rt, sessionId).map((/** @type {any} */ j) => clipText(String(j.label ?? j.command ?? 'a background job'), 80)),
    ...(held.subagents ? [held.subagents === 1 ? 'a background subagent' : `${held.subagents} background subagents`] : []),
    ...(held.looping ? ['a /loop'] : []),
    // Its work has ended, and the CLI still owes the turn that reports it (claude-stdin.mjs, reportsOwed).
    ...(held.owed ? ['a report of finished work'] : []),
  ];
}

/**
 * Checks a save before it’s made. `change` edits a turn’s context as the save would (its persona, rules or folders).
 * Returns what to run once the save is made: nothing, or, confirmed, the Stop of each process it narrows.
 * @param {any} rt @param {string[]} sessionIds @param {(ctx: any, se: any) => void} change @param {boolean} confirmed
 */
export function guardNarrowing(rt, sessionIds, change, confirmed) {
  const hits = [];
  for (const id of sessionIds) {
    const execution = rt.running.executionOf(id);
    const se = rt.store.pending.session(id) ?? rt.s.sessions[id];
    // Every Claude Code process here offers its grant from the spawn; a record without one (a host’s, or a test’s
    // stand-in) has nothing to compare, and nothing is asked for it.
    if (!se || !execution || execution.retiring || typeof execution.control.grant !== 'function') continue;
    // A process still in its first turn holds old settings past it only once work is listed (found in review of #2173).
    const work = workOf(rt, id, execution);
    if (!execution.outlived && !work.length) continue;
    const before = probeContext(rt, se, execution);
    const after = probeContext(rt, se, execution);
    change(after, se);
    const { now, next } = execution.control.grant(rt.s.sessions[id] ?? se, before, after);
    // The save itself narrows (before to after), and what it leaves narrows the process’s own grant: a save that changes
    // no grant asks nothing, even while the process runs on a grant a save before it narrowed.
    // In its first turn, Stop ends the reply in progress too, so the question names it (found in review of #2173).
    const stops = execution.outlived ? work : ['its reply in progress', ...work];
    if (narrows(next[0], next[1]) && narrows(now, next[1]))
      hits.push({ id, handle: se.handle, where: rt.store.pending.thread(se.threadId)?.title ?? '', work: stops });
  }
  if (!hits.length) return () => {};
  if (!confirmed) {
    const said = hits.map((h) => `@${h.handle}’s running work${h.where ? ` in ‘${h.where}’` : ''}${h.work.length ? `: ${h.work.join(', ')}` : ''}`);
    throw Object.assign(httpError(409, `Saving this stops ${said.join('; and ')}.`), { code: 'narrows' });
  }
  return () => {
    for (const h of hits) {
      rt.stop(h.id, { by: 'you', jobs: 'stop', narrowed: true });
      goOnNarrowed(rt, h.id);
    }
  };
}

/**
 * Checks a save of a conversation’s rules or folders for one agent: what it would leave that agent, and each child under
 * it, whose rules and folders are its parent’s too. @param {any} rt @param {import('./child-grants.mjs').Saved} saved @param {boolean} confirmed
 */
export const guardConversation = (rt, saved, confirmed) =>
  guardNarrowing(
    rt,
    [saved.id, ...under(rt, saved.id).map((/** @type {any} */ se) => se.id)],
    (ctx, se) => Object.assign(ctx, { rules: rulesOf(rt, se, saved), addDirs: addDirsOf(rt, se, saved) }),
    confirmed,
  );

/**
 * Whether the grant a turn would start with now is narrower than the one the process started with. A save narrowed it
 * while the process’s first turn ran with nothing listed, which asked nothing: such a process doesn’t run on past that
 * turn under the old grant (live-process.mjs, `narrowed`; found in review of #2173).
 * @param {any} rt @param {string} sessionId @param {any} execution @returns {boolean}
 */
export function narrowedSince(rt, sessionId, execution) {
  const se = rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId];
  if (!se || typeof execution.control.grant !== 'function') return false;
  const { now, next } = execution.control.grant(rt.s.sessions[sessionId] ?? se, probeContext(rt, se, execution));
  return narrows(now, next[0]);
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
  // Its children may do only what it may (child-grants.mjs), so the save narrows them too.
  const own = Object.values(rt.store.pending.sessions()).filter((/** @type {any} */ se) => se.personaId === id);
  const sessions = [...own, ...childrenOf(rt, id).map((c) => c.se)];
  const after = guardNarrowing(
    rt,
    sessions.map((/** @type {any} */ se) => se.id),
    (ctx) => {
      ctx.persona = savedFor(ctx.persona, id, patch);
    },
    confirmStop === true,
  );
  const saved = rt.updatePersona(id, patch);
  after();
  return saved;
}
