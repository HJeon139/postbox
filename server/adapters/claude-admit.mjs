// Which message may enter a Claude Code process that outlived its turn: one whose turn, started now, would be the same
// process (designs/508/1975-live-process.md, “Which message enters a live process”).

import { FRESH_PROMPT, quietTools, runArgs } from './claude-code-args.mjs';
import { attachmentPaths } from './claude-code-remote.mjs';
import { STREAM_INPUT_ARGS } from './claude-stdin.mjs';
import { folderOf } from './folder.mjs';
import { formatMessage, turnGuide } from './guide.mjs';
import { noteLookLine } from './guide-look.mjs';
import { folderGrantsOf } from './hosts-copy.mjs';
import { personaGuideUpdate } from './persona-guide.mjs';

/** The flags that name the Claude Code session, each with the value after it, or alone. */
const SESSION_FLAGS = new Map([
  ['--session-id', 1],
  ['--resume', 1],
  ['--fork-session', 0],
  ['--resume-session-at', 1],
]);

/** `args` without the flags that name the session. @param {string[]} args @returns {string[]} */
export function sessionless(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const takes = SESSION_FLAGS.get(args[i]);
    if (takes === undefined) out.push(args[i]);
    else i += takes;
  }
  return out;
}

/**
 * The project’s folder and the folders the person added for this conversation (#66), apart from the agent’s own: what
 * deliver() passes as --add-dir on this computer (folderGrantsOf, hosts-copy.mjs).
 */
export const addDirsFor = folderGrantsOf;

/**
 * What a turn for `message` would start the CLI with now, in the process’s folder and its Claude Code session, and its
 * prompt. Only for this computer: a host turn has no live process. It runs on the process’s claude, so it takes
 * FRESH_PROMPT if the process did (`args`, what it started with).
 * @param {{ workRoot: string, cwd: string, session: any, message: any, ctx: any, args?: string[] }} o
 * @returns {{ args: string[], prompt: string, guide: string }}
 */
export function argsNow({ workRoot, cwd, session, message, ctx, args: started = [] }) {
  const turned = turnGuide(message, {
    persona: ctx.persona,
    session,
    handles: ctx.handles,
    room: ctx.room,
    asked: ctx.asked,
    roomFiles: ctx.roomFiles,
    standIn: ctx.standIn,
    headroom: ctx.headroom,
    running: ctx.running,
    places: ctx.places,
    browser: ctx.browser,
    picks: ctx.picks,
    project: ctx.project,
    brief: session?.brief,
    jobsWake: true,
  });
  const id = ctx.state.claudeSessionId;
  const fresh = started.includes(FRESH_PROMPT[0]);
  const args = runArgs(workRoot, { ctx, cwd, id, resume: true, guide: turned.guide, addDirs: addDirsFor(ctx, cwd), fork: null, remote: null, fresh });
  return {
    args: [...args, ...STREAM_INPUT_ARGS],
    prompt: personaGuideUpdate(ctx.persona, ctx.state, message) + formatMessage(turned.message, attachmentPaths(ctx, null)),
    guide: turned.guide,
  };
}

/**
 * `args` without these rules in its `--allowedTools` list: what a process’s arguments are once its first turn’s own
 * rules, the ones it had for that turn only, are left out. @param {string[]} args @param {string[]} rules
 */
export function withoutAllowed(args, rules) {
  if (!rules.length) return args;
  // One copy per rule: a conversation rule that equals a turn’s own stays, as a later turn has it too.
  const drop = new Map();
  for (const r of rules) drop.set(r, (drop.get(r) ?? 0) + 1);
  const out = [];
  let inList = false;
  for (const a of args) {
    if (a.startsWith('--')) inList = a === '--allowedTools';
    else if (inList && drop.get(a) > 0) {
      drop.set(a, drop.get(a) - 1);
      continue;
    }
    out.push(a);
  }
  return out;
}

/** Whether two argument lists are the same once the session flags are left out. @param {string[]} a @param {string[]} b */
export function sameProcess(a, b) {
  const x = sessionless(a);
  const y = sessionless(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/**
 * What a turn for `message` would write into the process now, if a process started for it now would be this one: its
 * arguments, prompt and guide; or null, and the message waits for the process to exit. `started` is what the process
 * started with (claude-live.mjs), and `running` the Claude Code session its init named.
 * @param {any} started @param {string | null} running @param {any} session @param {any} message @param {any} ctx
 * @returns {{ args: string[], prompt: string, guide: string } | null}
 */
export function admitted(started, running, session, message, ctx) {
  // Its own Claude Code session only: a turn that would resume another, or fork, starts a process of its own.
  if (!running || ctx.state.claudeSessionId !== running) return null;
  // Its own folder only: a turn that would run in another folder starts a process of its own.
  if (folderOf(ctx.persona, ctx.project, started.workRoot) !== started.cwd) return null;
  // A process started with rules allowed once takes no later message (#2156): they were for that turn only.
  if (started.allowedOnce) return null;
  // Nor one whose environment lets a turn end with no text after a tool this message’s turn may not end on (#2519): a
  // user’s turn in a no-reply lint turn’s process would end after define_term with no reply. A lint turn enters a
  // user turn’s process, and may be re-prompted for a line there, rather than wait for its background work.
  const quiet = quietTools(message);
  if (started.quiet.some((/** @type {string} */ t) => !quiet.includes(t))) return null;
  const now = argsNow({ ...started, session, message, ctx });
  if (!sameProcess(now.args, withoutAllowed(started.args, started.scoped))) return null;
  noteLookLine(ctx, now.prompt);
  return now;
}

/**
 * The arguments the process started with, and those a turn would start with for each context: whether a save narrows.
 * @param {any} started  what the process started with (claude-live.mjs)
 */
export const grantOf =
  (started) =>
  (/** @type {any} */ session, /** @type {any[]} */ ...ctxs) => ({
    // Without its first turn’s own rules, which no later turn has (allowed once, and each attachment’s Read).
    now: withoutAllowed(started.args, started.scoped),
    next: ctxs.map((ctx) => argsNow({ ...started, session, message: { kind: 'user', text: '' }, ctx }).args),
  });
