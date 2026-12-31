// Has the shell agy runs a command in write down its process group before the command starts (#1606), through the arguments
// agy’s PreToolUse hook may change. Postbox reads it as the command ends, to find what that left running
// (server/adapters/agy-leftovers.mjs). It runs after the call is allowed, so what’s decided on, and shown, is the command
// the agent wrote. agy tells the agent that a hook changed the command.

import { isAbsolute, join } from 'node:path';
import { stepId } from './agy-step.mjs';

/** The shells whose words these are. In another, the command runs as it was written, and what it leaves isn’t found. */
const SHELLS = /^(?:ba|z|da|k)?sh$/;

/** Whether the shell agy runs commands in, from its environment, is one whose group is written down. @param {NodeJS.ProcessEnv} env */
export const groupsShell = (env) => SHELLS.test((env.SHELL ?? '/bin/sh').split('/').at(-1) ?? '');

const quoted = (/** @type {string} */ s) => `'${s.replaceAll("'", "'\\''")}'`;

/**
 * The hook’s answer, with the line that writes the group down when it allows a command and Postbox asked for it.
 * @param {{ decision: string, reason?: string, overwrite?: Record<string, any> }} out @param {any} event @param {NodeJS.ProcessEnv} env
 */
export function recordGroup(out, event, env) {
  const dir = env.POSTBOX_AGY_GROUPS ?? '';
  const args = { ...event?.toolCall?.args, ...out.overwrite };
  if (out.decision !== 'allow' || event?.toolCall?.name !== 'run_command' || typeof args.CommandLine !== 'string') return out;
  if (!isAbsolute(dir) || !groupsShell(env)) return out;
  const step = stepId({ conversation_id: event.conversationId, step_index: event.stepIdx });
  if (!/^agy-[0-9a-f]{8}-\d+$/.test(step)) return out;
  return { ...out, overwrite: { ...args, CommandLine: `{ echo $$ > ${quoted(join(dir, step))}; } 2>/dev/null\n${args.CommandLine}` } };
}
