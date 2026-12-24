// Which message may enter a Claude Code process that outlived its turn (#1975, slice 2, part 2b; designs/508/
// 1975-live-process.md, “Which message enters a live process”): one whose turn, started now, would be the same process.
// Its arguments, built as deliver() builds them for the message now, with the process’s token in the MCP URL, must equal
// the process’s own, leaving out the flags that name the Claude Code session: `--session-id <id>` at the start and
// `--resume <id>` after it describe the same process, not a grant. The guide is one of the arguments
// (`--append-system-prompt`), so a changed guide waits for the exit too, as the owner decided on 10 December 2026, UTC.

import { runArgs } from './claude-code-args.mjs';
import { attachmentPaths } from './claude-code-remote.mjs';
import { STREAM_INPUT_ARGS } from './claude-stdin.mjs';
import { formatMessage, turnGuide } from './guide.mjs';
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
 * deliver() passes as --add-dir on this computer. @param {any} ctx @param {string} cwd @returns {string[]}
 */
export function addDirsFor(ctx, cwd) {
  return [...new Set([ctx.project?.folder, ...(ctx.addDirs ?? [])])].filter((d) => d && d !== cwd);
}

/**
 * What a turn for `message` would start the CLI with now, in the process’s folder and its Claude Code session, and its
 * prompt. Only for this computer: a host turn has no live process.
 * @param {{ workRoot: string, cwd: string, session: any, message: any, ctx: any }} o
 * @returns {{ args: string[], prompt: string, guide: string }}
 */
export function argsNow({ workRoot, cwd, session, message, ctx }) {
  const turned = turnGuide(message, {
    persona: ctx.persona,
    session,
    handles: ctx.handles,
    room: ctx.room,
    asked: ctx.asked,
    standIn: ctx.standIn,
    headroom: ctx.headroom,
    project: ctx.project,
    brief: session?.brief,
    jobsWake: true,
  });
  const id = ctx.state.claudeSessionId;
  const args = runArgs(workRoot, { ctx, cwd, id, resume: true, guide: turned.guide, addDirs: addDirsFor(ctx, cwd), fork: null, remote: null });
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
