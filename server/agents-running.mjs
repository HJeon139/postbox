// The long commands that the agents an agent works with run now on its computer (#2648): in the UAT rerun of #2630,
// helpers on one Mac ran `npm run check` at once, with nothing in their turns to say a sibling’s had started. Postbox
// shows what runs and adds no lock, limit or setting (designs/architecture/child-sessions.md, “What the others are
// running”). A long command is a background job, whose record keeps its command and start, or a shell call that has
// held its turn a minute or more, whose start the running turn keeps in memory.

import { span } from './child-headroom.mjs';
import { hostOf } from './remote/placement.mjs';

/** How long a shell call holds its turn before it counts as long: the guide’s “work over a minute”. */
const LONG_MS = 60_000;

/**
 * A shell call of the agent’s own started in this turn, with its command, unless it runs in the background, which its
 * job record keeps. @param {any} turn @param {{ id: string, name: string, input?: any, who?: string|null }} call
 */
export function commandStarted(turn, call) {
  const command = call?.input?.command;
  if (call?.name !== 'Bash' || call.who || typeof command !== 'string' || call.input.run_in_background === true) return;
  (turn.commands ??= new Map()).set(call.id, { command: command.slice(0, 1000), since: Date.now() });
}

/** A step that is no longer running ends its shell call. @param {any} turn @param {string} id @param {string} state */
export function commandEnded(turn, id, state) {
  if (state !== 'running') turn.commands?.delete(id);
}

/**
 * The shell calls a running turn holds. They live on the turn, read only while it’s in rt.turns, which a Stop, an end
 * or its process’s exit leaves at once (Running.end), so a call cut short is never listed. @param {any} turn
 */
const heldCommands = (turn) => turn?.commands?.values() ?? [];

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
  const line = (/** @type {string} */ handle, /** @type {unknown} */ command, /** @type {number} */ since) =>
    `- @${handle}: \`${shortCommand(String(command ?? ''))}\` for ${span(Math.max(0, now - since))}`;
  return family(rt, se)
    .flatMap(({ se: other }) => {
      const jobs = (other.jobs ?? []).filter((/** @type {any} */ j) => j.state === 'running' && Number.isFinite(j.startedAt));
      const held = [...heldCommands(rt.turns?.get(other.id))].filter((c) => now - c.since >= LONG_MS);
      return [...jobs.map((/** @type {any} */ j) => line(other.handle, j.command, j.startedAt)), ...held.map((c) => line(other.handle, c.command, c.since))];
    })
    .join('\n');
}

/** The turn’s section with those lines, or nothing. @param {string} running */
export const runningText = (running) =>
  running
    ? `## Running now on this computer\n\nAgents you work with are running these long commands now. Two full test runs at once have slowed each other past their timeouts, so choose when to start one of your own:\n${running}`
    : '';
