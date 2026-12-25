// The long commands that the agents an agent works with run now on its computer (#2648): in the UAT rerun of #2630,
// helpers on one Mac ran `npm run check` at once, with nothing in their turns to say a sibling’s had started. Postbox
// lists them at a turn’s start and tells a running turn of one started since, and adds no lock, limit or setting
// (designs/architecture/child-sessions.md, “What the others are running”). A long command is a background job, or a
// shell call that has held its turn a minute or more, whose start the running turn keeps in memory.

import { span } from './child-headroom.mjs';
import { hostOf } from './remote/placement.mjs';

/** How long a shell call holds its turn before it counts as long: the guide’s “work over a minute”. */
const LONG_MS = 60_000;

/**
 * A shell call of the agent’s own started in this turn, with its command, unless it starts in the background, which its
 * job record keeps. Whether it was recorded. @param {any} turn @param {{ id: string, name: string, input?: any, who?: string|null }} call
 */
export function commandStarted(turn, call) {
  const command = call?.input?.command;
  if (call?.name !== 'Bash' || call.who || typeof command !== 'string' || call.input.run_in_background === true) return false;
  (turn.commands ??= new Map()).set(call.id, { command: command.slice(0, 1000), since: Date.now() });
  return true;
}

/**
 * A step no longer running ends its shell call, and one that goes on as a job leaves it to the job’s record.
 * @param {any} turn @param {string} id @param {string} state @param {string|null} [job]
 */
export function commandEnded(turn, id, state, job = null) {
  if (state !== 'running' || job) turn.commands?.delete(id);
}

/**
 * The shell calls a running turn holds. They live on the turn, read only while it’s in rt.turns, which a Stop, an end
 * or its process’s exit leaves at once (Running.end), so a call cut short is never listed. @param {any} turn
 */
const heldCommands = (turn) => turn?.commands?.values() ?? [];

/**
 * What a command does, in a line of at most 100 characters: no leading `cd <folder> &&` or `NAME=value`, which can
 * hold a token, no password in a URL, and no backtick, which would end the code span it’s shown in. @param {string} command
 */
export function shortCommand(command) {
  const line = command
    .replace(/^\s*(?:(?:cd\s+\S+\s*(?:&&|;)|[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|\S*))\s*)+/, '')
    .split('\n')[0]
    .replace(/(\/\/)[^\s/@]+@/g, '$1…@')
    .replaceAll('\x60', "'")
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

/** `watch` or `sleep` run as a command (at the start, or after a space, `;`, `&`, `|` or `(`), or `--watch`. */
const WATCH = /(?:^|[\s;&|(])watch\s|--watch\b/;
const SLEEP = /(?:^|[\s;&|(])sleep\s/;
/** What follows a loop’s `do`. */
const LOOP_BODY = /(?:^|[\s;&|(])(?:for|while|until)\s[\s\S]*?[\s;]do\s([\s\S]*)/;

/**
 * A command that waits more than it works: a loop whose body sleeps, such as one polling GitHub, the most common long
 * command in the UAT room (#2648), or a watch. A sleep outside a loop, as in `npm run check && sleep 1`, doesn’t make one.
 * @param {string} command
 */
function waits(command) {
  if (WATCH.test(command)) return true;
  const body = command.match(LOOP_BODY)?.[1];
  return body !== undefined && SLEEP.test(body);
}

/**
 * The long commands those agents run now, but for one that waits: who, the command and since when.
 * @param {any} rt @param {any} se  the session whose turn this is @param {number} now
 * @returns {{ handle: string, command: string, since: number }[]}
 */
function runningNow(rt, se, now) {
  return family(rt, se).flatMap(({ se: other }) => {
    const jobs = (other.jobs ?? []).filter((/** @type {any} */ j) => j.state === 'running' && Number.isFinite(j.startedAt));
    const held = [...heldCommands(rt.turns?.get(other.id))].filter((c) => now - c.since >= LONG_MS);
    const all = [
      ...jobs.map((/** @type {any} */ j) => ({ handle: other.handle, command: String(j.command ?? ''), since: j.startedAt })),
      ...held.map((c) => ({ handle: other.handle, command: c.command, since: c.since })),
    ];
    return all.filter((e) => !waits(e.command));
  });
}

/** @param {{ handle: string, command: string, since: number }[]} entries @param {number} now */
const linesOf = (entries, now) => entries.map(({ handle, command, since }) => `- @${handle}: \`${shortCommand(command)}\` ${ranFor(now - since)}`).join('\n');

/** How long it has run; a job is listed as it starts, and span() rounds up to a minute. @param {number} ms */
const ranFor = (ms) => (ms < 60_000 ? 'for under a minute' : `for ${span(ms)}`);

/**
 * A line for each long command those agents run now: who, the command in short, and for how long. Empty when none runs.
 * @param {any} rt @param {any} se  the session whose turn this is @param {number} [now]
 */
export const runningNear = (rt, se, now = Date.now()) => linesOf(runningNow(rt, se, now), now);

const WHY = 'Two full test runs at once have slowed each other past their timeouts, so if one of these is a test run, choose when to start your own';

/** The turn’s section with those lines, or nothing. @param {string} running */
export const runningText = (running) =>
  running ? `## Running now on this computer\n\nAgents you work with are running these long commands now. ${WHY}:\n${running}` : '';

/** @param {{ handle: string, since: number }} e */
const keyOf = (e) => `${e.handle} ${e.since}`;

/**
 * The section for a turn’s start, whose commands the turn won’t be told of again (tellRunning).
 * @param {any} rt @param {any} se @param {any} turn @param {number} [now]
 */
export function runningSection(rt, se, turn, now = Date.now()) {
  const entries = runningNow(rt, se, now);
  turn.toldRunning = new Set(entries.map(keyOf));
  return runningText(linesOf(entries, now));
}

/**
 * As its agent starts a shell call, tells a running turn of a long command started since its turn began or it was last
 * told, where its harness takes a word mid-turn (turn.say): helpers started together each began with nothing listed.
 * @param {any} rt @param {any} turn @param {number} [now]
 */
export function tellRunning(rt, turn, now = Date.now()) {
  const se = rt.s.sessions[turn.sessionId];
  if (!turn.say || !se) return;
  const entries = runningNow(rt, se, now);
  const told = (turn.toldRunning ??= new Set());
  if (entries.every((e) => told.has(keyOf(e)))) return;
  for (const e of entries) told.add(keyOf(e));
  turn.say(`[Postbox] Agents you work with are running these long commands on this computer now. ${WHY}:\n${linesOf(entries, now)}`);
}
