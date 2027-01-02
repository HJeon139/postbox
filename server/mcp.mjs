// The MCP server: Postbox’s UI tools over JSON-RPC 2.0 (MCP’s Streamable HTTP transport, JSON responses), one endpoint
// for every backend (designs/backends.md, “MCP”). The tools’ definitions are in shared/mcp-tools.mjs; their handlers are
// here. A call needs the token of the session’s running turn, or of its live process between turns, so a stopped turn’s
// process can’t post (#126) and a script that knows a session id can’t act as that agent (#54).

import { GONE_TOOLS, TOOL_DEFS } from '../shared/mcp-tools.mjs';
import { namedImageParts } from '../shared/remote-protocol-parts.mjs';
import { answersWithImages } from './adapters/tool-pictures.mjs';
import { withCheck } from './app-check-wait.mjs';
import { periodFor } from './background-period.mjs';
import { offersBring } from './bring.mjs';
import { withCardPicture } from './card-pictures.mjs';
import { noteAnswer, notedTools } from './empty-reply.mjs';
import { callBy } from './mcp-call-by.mjs';
import { callerOf } from './mcp-caller.mjs';
import { asksByPrompt, NOT_YOUR_PROMPT, permission, toAbortSignal } from './permission-prompt.mjs';
import { keptIfShown } from './review-files.mjs';
import { AgentFileError } from './runtime.mjs';
import { recordedTools } from './scheduled-wakes.mjs';
import { withUrgent } from './subagent-end.mjs';
import { closedTo, READ_TOOLS, unsaved } from './tool-gate.mjs';
import { viewApp } from './view-app/view-app.mjs';

// The tools live in shared/mcp-tools.mjs, which the host’s shim serves too (#120); this keeps their old import working.
export { READ_TOOLS, TOOL_DEFS };

const PROTOCOL = '2025-06-18';

const ENDED = 'This call came from an agent turn that was stopped or has ended, so Postbox didn’t run it.';

/**
 * Handles one JSON-RPC message (or a batch). Returns the response body, or null for notifications.
 * @param {import('./runtime.mjs').Runtime} rt @param {string|null} sessionId @param {any} body
 * @param {string|null} [turnToken]  the turn’s token from the URL, if it carried one
 * @param {AbortSignal|import('node:http').ServerResponse|null} [closeOrSignal]  aborted/closed when the HTTP client disconnects
 */
export async function handleMcp(rt, sessionId, body, turnToken = null, closeOrSignal = null) {
  // One signal for the request, however many calls a batch holds, so a batch adds one listener to the response.
  const gone = toAbortSignal(closeOrSignal);
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => one(rt, sessionId, m, turnToken, gone)))).filter(Boolean);
    return out.length ? out : null;
  }
  return one(rt, sessionId, body, turnToken, gone);
}

async function one(rt, sessionId, msg, turnToken, gone) {
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Not a JSON-RPC 2.0 request.' } };
  }
  const isNotification = msg.id === undefined;
  const reply = (result) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } });
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'postbox', version: '0.2.0' },
        instructions:
          'Postbox renders your UI. Reply in Markdown; use show_block for questions and show_app for interactive software. Tools never block: answers arrive as new messages.',
      });
    case 'notifications/initialized':
    case 'notifications/cancelled': // lint-allow spelling: the MCP protocol’s method name.
      return null;
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOL_DEFS.filter((t) => offered(rt, sessionId, turnToken, t.name)) });
    case 'tools/call':
      return callTool(rt, sessionId, msg, turnToken, gone, { reply, fail });
    default:
      return fail(-32601, `Method “${msg.method}” isn’t supported.`);
  }
}

/**
 * A tools/call: whose it is, whether it may run, and its answer.
 * @param {any} rt @param {string} sessionId @param {any} msg @param {string | null} turnToken @param {AbortSignal | null} gone
 * @param {{ reply: (result: any) => any, fail: (code: number, message: string) => any }} answer  how one() answers it
 */
async function callTool(rt, sessionId, msg, turnToken, gone, { reply, fail }) {
  if (!rt.s.sessions[sessionId]) return fail(-32602, 'Unknown Postbox session. Connect with /mcp?session=<id>.');
  const name = msg.params?.name;
  const args = msg.params?.arguments ?? {};
  const gated = gate(rt, sessionId, turnToken);
  if (gated) return fail(-32001, gated.refused);
  if (closedTo(rt, name)) return reply({ content: [{ type: 'text', text: closedTo(rt, name) }], isError: true }); // tool-gate.mjs
  const turn = rt.turns.get(sessionId) ?? null;
  // Between turns, a write lands in the live process’s background period, or is refused (background-period.mjs).
  const between = turn ? null : betweenTurns(rt, sessionId, turnToken, name, args);
  const period = between?.period ?? null;
  const tools = { ...rt.toolsFor(sessionId, turn, { period }), ...recordedTools(rt, turn, notedTools(turn, ownTools(rt, sessionId, turn, period))) };
  if (name === 'permission_prompt') return reply(asksByPrompt(rt, sessionId) ? await permission(rt, sessionId, args, gone) : NOT_YOUR_PROMPT);
  if (Object.hasOwn(GONE_TOOLS, name)) return reply({ content: [{ type: 'text', text: GONE_TOOLS[name] }], isError: true });
  if (!(name in tools) || !TOOL_DEFS.some((t) => t.name === name)) return fail(-32602, `There’s no tool called “${name}”.`);
  if (between?.refused) return reply({ content: [{ type: 'text', text: between.refused }], isError: true });
  // Which agent in the turn made it, if it says (#2780). A client that left while it waited to learn that made no call.
  const goneBefore = gone?.aborted;
  const by = await callBy(turn, name, msg.params, gone);
  if (gone?.aborted && !goneBefore) return fail(-32001, 'The call’s connection closed before it ran, so Postbox didn’t run it.');
  try {
    // An app’s files (#54) and a review’s images (#780) may come from the agent’s folder, which Postbox reads itself.
    const app =
      name === 'show_app' || name === 'update_app'
        ? await rt.assets.appFiles(sessionId, args)
        : await rt.assets.blockFiles(sessionId, name, args, { threadId: turn?.threadId });
    // Reading its files takes a while (#2219): the turn may have been stopped, or the store closed, since the call came.
    const late = () => refusedLate(rt, { sessionId, turnToken, turn, period, name, args: app.args, by });
    const r = await withCheck(rt.apps, name, await keptIfShown(app, (given) => late() ?? tools[name](app.args, given, by)), gone, turn);
    return reply(await answerOf(rt, sessionId, { name, r, args: app.args, turn }));
  } catch (e) {
    if (e instanceof AgentFileError) return reply({ content: [{ type: 'text', text: e.message }], isError: true });
    return reply({ content: [{ type: 'text', text: e.userMessage ?? e.message }], isError: true });
  }
}

/**
 * Whether a tool call may run, by whose it is (mcp-caller.mjs): null if it may, else why not, as a JSON-RPC refusal
 * (no token, or no one’s).
 * @param {any} rt @param {string} sessionId @param {string | null} token
 * @returns {{ refused: string } | null}
 */
function gate(rt, sessionId, token) {
  if (token === null)
    return {
      refused:
        'Postbox runs tool calls only from an agent turn it started, which carries its own token, so it didn’t run this one. Call the tool from your turn; for a large app, use codePath.',
    };
  return callerOf(rt, sessionId, token) ? null : { refused: ENDED };
}

/**
 * A call the gate let through with no turn running is its live process’s, between turns: a read runs, and so does a
 * prompt, which a background subagent asks between turns too, as claimPrompt decides (prompt-claim.mjs). A write lands
 * in the process’s background period, or is refused with why, as the tool’s answer (background-period.mjs). Null when
 * the call isn’t a process’s between turns.
 * @param {any} rt @param {string} sessionId @param {string | null} token @param {string} name @param {any} args
 * @returns {{ period: any, refused?: undefined } | { refused: string, period?: undefined } | null}
 */
function betweenTurns(rt, sessionId, token, name, args) {
  const execution = callerOf(rt, sessionId, token)?.between;
  if (!execution || READ_TOOLS.has(name) || name === 'permission_prompt') return null;
  return periodFor(rt, execution, name, args);
}

/**
 * The refusal of a call that may no longer write, as its tool’s answer, or null. The tool didn’t run, so it’s noted
 * here, as the tool would be (empty-reply.mjs, notedTools): the agent went on after any ending reaction (#2780).
 * A call whose turn has ended or was stopped since it came is refused, read or write, and noted nowhere: a live
 * process’s next turn holds the same token, so the gate alone would run it, with the ended turn’s tools, in the next turn.
 * @param {any} rt
 * @param {{ sessionId: string, turnToken: string | null, turn: any, period?: any, name: string, args: any, by: import('./mcp-call-by.mjs').CallBy }} call  period: the background period a call between turns writes in
 */
function refusedLate(rt, { sessionId, turnToken, turn, period, name, args, by }) {
  if (turn?.closed) return { ok: false, message: ENDED };
  // One that came between turns, whose period a turn has settled since: that turn’s end has checked and recorded it.
  if (period && rt.running.executionOf(sessionId)?.period !== period) return { ok: false, message: ENDED };
  const message = gate(rt, sessionId, turnToken)?.refused ?? betweenTurns(rt, sessionId, turnToken, name, args)?.refused ?? closedTo(rt, name);
  if (!message) return null;
  const r = { ok: false, message };
  noteAnswer(turn, name, r, args, by);
  return r;
}

/**
 * Whether tools/list offers a tool: bring_to_conversation only to a turn in a side or topic thread, not a summary
 * turn (#128, #382), permission_prompt only to a backend that asks through it (server/permission-prompt.mjs), and
 * every other tool always.
 */
function offered(rt, sessionId, turnToken, name) {
  const turn = rt.turns.get(sessionId);
  if (name === 'bring_to_conversation') return Boolean(turn && callerOf(rt, sessionId, turnToken)?.turn) && offersBring(rt, turn);
  return name !== 'permission_prompt' || asksByPrompt(rt, sessionId);
}

/** What view_app needs of the turn: where it speaks, how to end its reply so far, and whether its agent sees images. */
function viewContext(rt, sessionId, turn) {
  const se = rt.session(sessionId);
  const caps = rt.adapters.get(rt.personas.forSession(se)?.backend)?.capabilities;
  return {
    threadId: () => turn?.threadId ?? se.threadId,
    endSegment: () => {
      if (turn) turn.segment = null;
    },
    images: answersWithImages(caps),
    files: caps?.scriptsTools === true,
  };
}

/**
 * view_app and the asset tools: their own modules’, beside the runtime’s tools, and recorded as they are (#466).
 * period: the background period a call between turns writes in, which an asset write checks as it lands.
 */
function ownTools(rt, sessionId, turn, period) {
  return {
    view_app: (a) => viewApp(rt, sessionId, a, viewContext(rt, sessionId, turn)),
    ...rt.assets.tools(sessionId, turn, { period }),
  };
}

/**
 * A tool’s answer as its agent reads it, once what the call wrote is on disk (tool-gate.mjs, unsaved).
 * @param {any} rt @param {string} sessionId @param {{ name: string, r: any, args: any, turn: any }} did  turn: the one that made the call
 */
async function answerOf(rt, sessionId, { name, r: did, args, turn }) {
  const refused = did.ok === false && !did.waiting;
  const lost = refused ? null : await unsaved(rt, name, did);
  // A read that couldn’t save what it asked for still gives what it read, with why its promise may not hold.
  if (lost && !READ_TOOLS.has(name)) return { content: [{ type: 'text', text: lost }], isError: true };
  // After the write, as the page draws only what’s saved.
  const r = refused || lost ? did : await withCardPicture(rt, sessionId, { name, args, r: did, turn });
  // An urgent note for the agent comes first (#229): this is how it hears one mid-turn.
  const said = r.results ? JSON.stringify(r.results) : r.message;
  const text = withUrgent(rt, sessionId, lost ? `${said}\n\n${lost}` : said, turn);
  return { content: contentOf(text, r), isError: refused };
}

/**
 * A tool’s reply as MCP content: its text, and for a backend that sees images, the picture view_app took (#95) and the
 * pictures read_message gives, a review’s (#2581) or a message’s (#2896), each after its name.
 */
const contentOf = (text, r) => [
  { type: 'text', text },
  ...(r.image ? [{ type: 'image', data: r.image.data, mimeType: r.image.mimeType }] : []),
  ...namedImageParts(r.images ?? []),
];
