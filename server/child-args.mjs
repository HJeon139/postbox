// What start_agent is given, checked before anything starts (#2407): a harness under another name, or an option of the wrong
// type, was ignored, so a child started somewhere else than its parent asked. Any other extra goes by: Claude Code often
// adds a `description`, as its own subagent tool takes one, and it changes nothing.

import { AGENT_TOOL_DEFS } from '../shared/mcp-tools-agents.mjs';

const OPTIONS = /** @type {Record<string, { type: string }>} */ (AGENT_TOOL_DEFS.find((t) => t.name === 'start_agent')?.inputSchema.properties ?? {});
const TYPES = /** @type {Record<string, string>} */ ({ string: 'text', boolean: 'true or false', array: 'a list of text' });
/** A value’s type as the schema names it. @param {unknown} v */
const typeOf = (v) => (Array.isArray(v) ? 'array' : typeof v);
/** Other names for a harness, the one Postbox’s own settings use first. */
const HARNESS_TOO = ['backend', 'provider', 'cli'];

/** Why start_agent can’t take these, or null. One given as null is one left out. @param {Record<string, unknown>} args @returns {string | null} */
export function wrongArgs(args) {
  const other = HARNESS_TOO.find((name) => args[name] != null);
  if (other) return `start_agent has no \`${other}\`. Name the harness in \`harness\`.`;
  if (args.stay === true && args.message != null) return '`stay` takes a task of your own: one started for a `message` leaves once it has answered.';
  const wrong = Object.keys(OPTIONS).find((name) => args[name] != null && typeOf(args[name]) !== OPTIONS[name].type);
  return wrong ? `\`${wrong}\` must be ${TYPES[OPTIONS[wrong].type]}.` : null;
}
