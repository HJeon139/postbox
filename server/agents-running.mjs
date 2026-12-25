// The long commands that the agents an agent works with run now on its computer (#2648). In the UAT rerun of #2630,
// helpers on one Mac ran `npm run check` at once: one test hit its timeout, and one waited for another’s test slot, with
// nothing in their turns to say a sibling’s run had started. Postbox shows what runs and adds no lock, limit or setting:
// the agent chooses when to start its own (the owner, 24–25 December 2026).
//
// A long command is a background job its agent started (job-records.mjs): the session already keeps its command and
// its start. A command that holds its turn keeps no start, so it isn’t listed.

import { span } from './child-headroom.mjs';
import { hostOf } from './remote/placement.mjs';

/** What a command does, with no leading `cd <folder> &&` and no more than a line. @param {string} command */
function shortCommand(command) {
  const line = command
    .replace(/^\s*cd\s+\S+\s*(?:&&|;)\s*/, '')
    .split('\n')[0]
    .trim();
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}

/**
 * The agents a session works with: its parent, the others its parent started, and the ones it started. One pass over
 * the sessions here now, whatever the room’s history. Read as published, since what it finds goes into a prompt
 * (tests/store-held-guard.test.mjs).
 * @param {any} rt @param {any} se @returns {{ se: any, persona: any }[]}
 */
function family(rt, se) {
  const personas = rt.s.personas;
  const persona = personas[se.personaId];
  const by = persona?.child?.by ?? null;
  const all = Object.values(rt.s.sessions)
    .map((/** @type {any} */ other) => ({ se: other, persona: personas[other.personaId] }))
    .filter(({ se: other, persona: p }) => other.id !== se.id && p && (other.id === by || p.child?.by === se.id || (by && p.child?.by === by)));
  // Only those on its computer share its processor and ports.
  return all.filter((c) => hostOf(c.persona) === hostOf(persona));
}

/**
 * A line for each long command those agents run now: who, the command in short, and for how long. Empty when none runs.
 * @param {any} rt @param {any} se  the session whose turn this is @param {number} [now]
 */
export function runningNear(rt, se, now = Date.now()) {
  return family(rt, se)
    .flatMap(({ se: other }) =>
      (other.jobs ?? [])
        .filter((/** @type {any} */ j) => j.state === 'running' && Number.isFinite(j.startedAt))
        .map((/** @type {any} */ j) => `- @${other.handle}: \`${shortCommand(String(j.command ?? ''))}\` for ${span(Math.max(0, now - j.startedAt))}`),
    )
    .join('\n');
}

/** The turn’s section with those lines, or nothing. @param {string} running */
export const runningText = (running) =>
  running
    ? `## Running now on this computer\n\nAgents you work with are running these long commands now. Two full test runs at once have slowed each other past their timeouts, so choose when to start one of your own:\n${running}`
    : '';
