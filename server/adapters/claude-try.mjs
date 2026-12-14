// Trying a model on Claude Code (#1977, try-run.mjs): `claude -p` for one turn, with no tools, MCP servers or hooks, and
// no saved session. It loads the person’s settings as a turn does, since those can say which provider the models are.

import { SYSTEM } from '../claude-once.mjs';
import { LISTING_SETTINGS } from '../remote/host/harness-models.mjs';
import { CLAUDE_CODE_CAPABILITIES } from './claude-code-remote.mjs';
import { exitFailure, resultError } from './claude-result.mjs';
import { createStreamMapper } from './claude-stream.mjs';
import { effortOf, HOST_SOURCES, modelOf } from './setup.mjs';
import { notItsModel, runTry, TRY_PROMPT, tryContext, tryPersona } from './try-run.mjs';

/** @param {any} persona */
export const claudeTryArgs = (persona) => [
  '-p',
  '--output-format',
  'stream-json',
  '--verbose',
  '--system-prompt',
  SYSTEM,
  '--model',
  modelOf(persona),
  '--effort',
  effortOf(persona),
  '--max-turns',
  '1',
  '--tools=',
  '--strict-mcp-config', // With no --mcp-config: no MCP server, as it has no tools.
  '--setting-sources',
  HOST_SOURCES.join(','),
  '--settings',
  JSON.stringify(LISTING_SETTINGS),
  '--no-session-persistence',
];

/** A result that says the sign-in ran out, as a turn on a host reads it (turns-messages.mjs). @param {any} result */
const signedOut = (result) => Object.entries(CLAUDE_CODE_CAPABILITIES.remote.signInError).every(([k, v]) => result?.[k] === v);

/**
 * @param {{ bin: string, spawn: any, kill: any, list: any }} adapter @param {string} model @param {import('./try-run.mjs').TryOn} on
 */
export function tryClaude({ bin, spawn, kill, list }, model, on) {
  const persona = tryPersona(model);
  const ctx = tryContext(persona, on.signal);
  const mapper = createStreamMapper(ctx, { effort: persona.effort });
  const cli = { name: 'Claude Code', spawnImpl: on.spawnOnHost?.() ?? spawn, bin, args: claudeTryArgs(persona), kill, list };
  return runTry(cli, on, ctx, {
    input: TRY_PROMPT,
    read: (e) => mapper.push(e),
    end: (code, stderr) => (signedOut(mapper.result) ? notItsModel(new Error(resultError(mapper.result) ?? undefined)) : exitFailure(mapper, code, stderr)),
  });
}
