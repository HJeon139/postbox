import { HOOK_REFUSES } from '../remote/host/agy-bypass.mjs';
import { setupOf } from './setup.mjs';

/** Run everything with Web off: the turn needs Postbox’s hook, or it doesn’t start. @param {any} persona */
export const agyBypassWebOff = (persona) => persona?.permissionMode === 'bypass' && !(Array.isArray(persona.tools) && persona.tools.includes('web.fetch'));

/**
 * Whether a turn runs Postbox’s hook where agy has hooks: in Auto always, and in Run everything when something the hook can
 * refuse is off. With Web on there, the hook only adds what it can hold: without it the turn runs, and the agent is told.
 * @param {any} persona
 */
export function agyHookWanted(persona) {
  if (persona?.permissionMode !== 'bypass') return true;
  const on = [...(Array.isArray(persona.tools) ? persona.tools : []), ...(setupOf(persona).canPublish ? ['publish'] : [])];
  return HOOK_REFUSES.some((limit) => !on.includes(limit));
}

/**
 * The persona’s permission mode as agy’s flags. Auto is always agy’s own --mode auto, which decides each call, with the hook
 * refusing only what Postbox owns (#2502). In the other modes, --dangerously-skip-permissions once the PreToolUse hook is
 * confirmed, which then decides (#370).
 */
export function modeArgs(persona, { hookConfirmed = false } = {}) {
  if (hookConfirmed && persona?.permissionMode !== 'auto') return ['--dangerously-skip-permissions'];
  switch (persona?.permissionMode) {
    case 'auto':
      return ['--mode', 'auto'];
    case 'acceptEdits':
      return ['--mode', 'accept-edits'];
    case 'bypass':
      return ['--dangerously-skip-permissions'];
    default:
      return [];
  }
}

/**
 * The CLI arguments for one turn. Pure, so the tests can check them. Every flag comes before the message: given
 * as --print=<message>, it is one argument whatever it starts with.
 * @param {{ persona: any, model: string, effort: string|null, sessionId?: string|null, prompt: string, addDirs?: string[], hookConfirmed?: boolean, stdin?: boolean }} turn
 *   stdin: the message goes on stdin, as on a host (agy-remote.mjs’s stdinLine), and --print is empty
 */
export function agyArgs({ persona, model, effort, sessionId = null, prompt, addDirs = [], hookConfirmed = false, stdin = false }) {
  if (agyBypassWebOff(persona) && !hookConfirmed)
    throw new Error(
      'Postbox couldn’t start its permission hook, which keeps Web off for this Antigravity agent in Run everything, so the turn didn’t start. The hook needs agy 1.4.7 or newer. Turn Web on for this agent, or pick another permission mode.',
    );
  return [
    // Passed wherever there’s one agy takes: left out, your agy settings decide (#60), as they do for an agent whose tier
    // agy lists no model of.
    ...(model ? ['--model', model] : []),
    ...(effort ? ['--effort', effort] : []),
    ...(sessionId ? ['--conversation', sessionId] : []),
    ...modeArgs(persona, { hookConfirmed }),
    // A message that starts with / is the person’s text, not one of agy’s commands.
    '--disable-slash-commands',
    '--output-format',
    'stream-json',
    ...addDirs.flatMap((d) => ['--add-dir', d]),
    ...(stdin ? ['--input-format', 'stream-json', '--print='] : [`--print=${prompt}`]),
  ];
}
