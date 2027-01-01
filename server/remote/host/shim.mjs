// Postbox’s tools on a remote host (#120): a stdio MCP server the harness runs as `node shim.mjs <turn>`, serving
// exactly the laptop’s tools (designs/architecture/remote-hosts.md, “Postbox’s tools on the host: a stdio shim” and
// “Permission prompts while nobody is connected”). The turn’s token is read from its folder on each connect, never
// from arguments or the environment, which other users can read through /proc. permission_prompt never allows on its
// own, and POSTBOX_SHIM_TIMINGS, for tests only, can only shorten a wait: it can make a prompt deny sooner, never allow.

// The shim is a state object (shim-state.mjs) and the modules that take it first: the daemon link (shim-link.mjs),
// the tool calls and permission prompts (shim-calls.mjs), and what it says to the harness (shim-harness.mjs).

import { TOOL_DEFS } from '../../../shared/mcp-tools.mjs';
import { createLineReader, REMOTE_LIMITS } from '../../../shared/remote-protocol.mjs';
import { paths } from './paths.mjs';
import { notify, toolCall } from './shim-calls.mjs';
import { fail, INITIALIZE, log, respond } from './shim-harness.mjs';
import { connect } from './shim-link.mjs';
import { settle, shimState } from './shim-state.mjs';

const CANCEL = 'notifications/cancelled'; // lint-allow spelling: the MCP protocol’s method name.

const turn = process.argv[2] ?? '';
const flags = process.argv.slice(3);
/** Whether the turn’s backend asks through permission_prompt (server/permission-prompt.mjs’s asksByPrompt). */
const asksByPrompt = !flags.includes('--no-prompt');
/**
 * tools/list’s tools: bring_to_conversation only for a turn Postbox says may post to the conversation (offersBring),
 * and permission_prompt only for a backend that asks through it.
 */
const LISTED = TOOL_DEFS.filter((t) => (t.name !== 'bring_to_conversation' || flags.includes('--bring')) && (t.name !== 'permission_prompt' || asksByPrompt));
const P = paths();
try {
  P.turn(turn);
} catch (e) {
  log(`${e.message} Run it as node shim.mjs <turn>.`);
  process.exit(2);
}
const sh = shimState(turn, P, { asksByPrompt });

// ── JSON-RPC from the harness (stdin) ───────────────────────────────────────────────

/** @param {string} text */
function fromHarness(text) {
  if (!text.trim()) return;
  let msg;
  try {
    msg = JSON.parse(text);
  } catch (e) {
    return fail(null, -32700, `A line wasn’t JSON (${e.message}).`);
  }
  if (Array.isArray(msg)) return fail(null, -32600, 'Batches aren’t supported: MCP 2025-06-18 sends one message per line.');
  // A response to a request: the shim sends none, so there’s nothing to match it to.
  if (msg?.jsonrpc === '2.0' && msg.method === undefined && msg.id !== undefined) return;
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(msg?.id ?? null, -32600, 'Not a JSON-RPC 2.0 request.');
  const isNotification = msg.id === undefined;
  switch (msg.method) {
    case 'notifications/initialized':
      return;
    case CANCEL: {
      // The client gave up on the call, so it gets no answer. A prompt it gave up on is the daemon’s to clear, so it
      // hears permission-canceled, and Postbox withdraws the card.
      const key = JSON.stringify(msg.params?.requestId);
      const id = sh.byRequest.get(key);
      if (id && settle(sh, id)?.kind === 'permission') notify(sh, 'permission-canceled', id);
      return;
    }
  }
  if (isNotification) return;
  switch (msg.method) {
    case 'initialize':
      return respond(msg.id, INITIALIZE);
    case 'ping':
      return respond(msg.id, {});
    case 'tools/list':
      return respond(msg.id, { tools: LISTED });
    case 'tools/call':
      return toolCall(sh, msg.id, msg.params);
    default:
      return fail(msg.id, -32601, `Method “${msg.method}” isn’t supported.`);
  }
}

function shutdown() {
  if (sh.stopping) return;
  sh.stopping = true;
  if (sh.retry) clearTimeout(sh.retry);
  for (const id of [...sh.pending.keys()]) settle(sh, id);
  const s = sh.sock;
  sh.sock = null;
  s?.destroy();
  process.stdout.write('', () => process.exit(0));
}

const stdin = createLineReader({
  onLine: (text) => fromHarness(text),
  onError: (e) => {
    log(e.message);
    fail(null, -32700, e.message);
  },
  maxBytes: REMOTE_LIMITS.lineBytes,
});
process.stdin.on('data', (chunk) => stdin.push(chunk));
process.stdin.on('end', () => {
  stdin.end();
  shutdown();
});
process.stdin.on('error', shutdown);
// The client went away mid-write: nothing is left to answer.
process.stdout.on('error', shutdown);

connect(sh);
