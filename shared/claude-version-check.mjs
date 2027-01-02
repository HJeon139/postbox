// Whether a host’s claude can run a remote turn, in one wording for the laptop and the host’s daemon (#1084). The
// laptop checks the daemon’s welcome; a daemon that says it checks (welcome.claudeChecks) checks again at the turn’s
// start, after looking for a claude installed since it connected, before it makes the turn’s folder.

import { lookedText } from './remote-protocol-parts.mjs';
import { olderThan } from './versions.mjs';

/**
 * The oldest claude a remote turn runs on (C3): from 2.1.187 a stdio server’s calls have the idle window the shim’s
 * `timeout` and progress keep open (the docs’ env-vars page, CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT).
 */
export const REMOTE_CLAUDE_MIN = '2.1.187';
/** The oldest claude with `--permission-prompts none` (the CLI reference), for a host with denyPrompts on (D2). */
export const DENY_PROMPTS_MIN = '2.1.259';
/**
 * The oldest claude checked to take `--system-prompt-snapshot off` (#2533): 2.1.296, 2.1.318 and 2.1.339 list it in
 * `claude --help`. An older one may know it too, but one that doesn’t refuses the flag and doesn’t start.
 */
export const FRESH_PROMPT_MIN = '2.1.296';

/** What a daemon’s welcome says of the host’s claude: where it is and its version, or undefined. @param {any} welcome */
export const hostClaudeOf = (welcome) => (Array.isArray(welcome?.harnesses) ? welcome.harnesses : []).find((x) => x?.name === 'claude-code');

/** That no claude was found on the host, where it looked, and what to do. @param {{ looked?: string[] } | null | undefined} h */
export function claudeMissing(h) {
  const looked = h?.looked?.length ? ` It looked in ${lookedText(h)}.` : '';
  return `Claude Code isn’t installed on the host.${looked} Install it there, or set claudePath in the host’s settings.`;
}

/**
 * Why a claude found at a path can’t run a remote turn, or null if it can: a version that couldn’t be read, or one older
 * than REMOTE_CLAUDE_MIN (or DENY_PROMPTS_MIN with denyPrompts). Each says what was found, and where.
 * @param {{ path: string | null, version?: string | null }} h  a claude that was found @param {boolean} [denyPrompts]
 */
export function claudeVersionProblem(h, denyPrompts = false) {
  const need = denyPrompts ? DENY_PROMPTS_MIN : REMOTE_CLAUDE_MIN;
  const why = denyPrompts ? ', which turning off permission prompts (denyPrompts) needs' : ', which remote turns need';
  const older = h.version ? olderThan(h.version, need) : null;
  if (older === null)
    return `Postbox couldn’t tell the version of Claude Code at ${h.path} on the host (it said ${h.version ? `“${h.version}”` : 'nothing'}). It needs ${need} or later${why}.`;
  if (older) return `Claude Code ${h.version} at ${h.path} on the host is older than ${need}${why}. Update it there with claude update.`;
  return null;
}
