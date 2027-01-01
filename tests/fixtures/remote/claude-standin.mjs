// A stand-in for `claude` on a remote host, for tests/integration/remote-pipeline.test.mjs (#120, V1), and on either
// computer for tests/integration/both-places.test.mjs (#2897). It replays recorded Claude Code streams, speaks MCP to
// Postbox’s server as it was told to, over stdio or HTTP, and writes tool_progress heartbeats while a call waits. It
// writes its events, and every line it wrote to stdout, under POSTBOX_STANDIN_TRACE.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

// The version permission-timeout.json recorded.
const VERSION = '2.1.308';
// Heartbeats copy the shape a probe on a Linux host recorded, but come far more often than the CLI’s 30 s.
const HEARTBEAT_MS = 250;
const FIXTURES = new URL('../claude-code/', import.meta.url);
const BLOCK = { id: 'pick', type: 'choice', version: 1, title: 'Pick', fallback: 'Pick one', prompt: 'Which?', options: [{ id: 'a', label: 'A' }] };

const argv = process.argv.slice(2);
if (argv[0] === '--version') {
  process.stdout.write(`${VERSION} (Claude Code)\n`);
  process.exit(0);
}
// `auth status`, which the daemon runs for a host’s sign-ins (server/remote/host/harness-account.mjs), answers as the
// recorded signed-in run and isn’t traced: it’s no turn.
if (argv[0] === 'auth' && argv[1] === 'status') {
  const run = JSON.parse(readFileSync(new URL('signin/claude-signed-in.json', import.meta.url), 'utf8'));
  process.stdout.write(run.stdout);
  process.exit(run.exit);
}

const TRACE = process.env.POSTBOX_STANDIN_TRACE || null;
/** @param {string} ev @param {Record<string, unknown>} [body] */
const trace = (ev, body = {}) => {
  if (TRACE) appendFileSync(join(TRACE, `${process.pid}.jsonl`), `${JSON.stringify({ ev, at: Date.now(), ...body })}\n`);
};
/** A recorded stream’s lines. @param {string} name */
const recorded = (name) =>
  readFileSync(new URL(`${name}.jsonl`, FIXTURES), 'utf8')
    .split('\n')
    .filter((l) => l.trim());
/** One line to stdout, which the runner appends to out.jsonl, and to the trace’s copy. @param {string} line */
const out = (line) => {
  writeSync(1, `${line}\n`);
  if (TRACE) appendFileSync(join(TRACE, `${process.pid}.out.jsonl`), `${line}\n`);
};

// The scenario is a word in the message, `standin:<name>`. allow plays permission-allow.jsonl, calling show_block and
// then permission_prompt for its Bash call; gate does the same, and once allowed the call “runs” until `go` appears in
// the trace folder; deny plays permission-deny.jsonl, asking permission_prompt for its call. child calls start_agent
// with a task that says “standin:edit”, and here does the same with here: true; edit, a temporary agent’s, changes
// a.txt and adds b.txt. calls makes the tool calls in the trace folder’s calls.json, in order, once. Those four, and
// any other turn, play model-effort.jsonl whole.
const message = await said();
// A temporary agent’s message holds what the person said too, so its own scenario is looked for first; and its parent starts
// it once, not again at its result.
const named = /\bstandin:(edit|plain)\b/.exec(message) ?? /\bstandin:(allow|gate|deny|child|here|calls)\b/.exec(message);
const scenario = !named || message.includes('the task you gave it') ? 'plain' : named[1];
const at = argv.indexOf('--mcp-config');
const server = at === -1 ? null : JSON.parse(argv[at + 1]).mcpServers?.postbox;
/** The .txt files the message names by path, as this process reads them. */
const files = [...message.matchAll(/\/[^\s"')\]]+\.txt/g)].map(([path]) => ({ path, text: existsSync(path) ? readFileSync(path, 'utf8') : null }));
trace('start', {
  files,
  pid: process.pid,
  ppid: process.ppid,
  argv,
  scenario,
  message,
  cwd: process.cwd(),
  resumeInterrupted: process.env.CLAUDE_CODE_RESUME_INTERRUPTED_TURN ?? null,
  server,
});

let sessionId = '';
// Stopped: the recorded result of a turn stopped with SIGINT, then the turn is over. Exit 1 is a guess, since that
// recording didn’t keep the exit code. SIGTERM is left at Node’s default.
const stopped = JSON.parse(recorded('background-stopped').at(-1) ?? '{}');
process.on('SIGINT', () => {
  trace('sigint');
  out(JSON.stringify({ ...stopped, session_id: sessionId || stopped.session_id }));
  process.exit(1);
});

/** The turn’s message: the whole of stdin, or, for stream-json, whose stdin stays open, its first line’s text. */
async function said() {
  if (!argv.includes('--input-format')) return readFileSync(0, 'utf8');
  for await (const line of createInterface({ input: process.stdin })) return JSON.parse(line).message.content[0].text;
  return '';
}

/** An MCP client over HTTP, as an agent on Postbox’s own computer has. @param {{ url: string }} s */
function connectHttp(s) {
  let ids = 0;
  const post = (/** @type {object} */ m) =>
    fetch(s.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', ...m }) });
  return {
    child: null,
    /** @param {string} method @param {object} params @returns {Promise<any>} */
    async request(method, params) {
      const m = await (await post({ id: ++ids, method, params })).json();
      if (m.error) throw new Error(m.error.message);
      return m.result;
    },
    /** @param {string} method */
    notify: (method) => void post({ method }),
    close: async () => {},
  };
}

/** An MCP client over the server’s stdio. @param {{ command: string, args?: string[], env?: Record<string, string> }} s */
function connect(s) {
  const child = spawn(s.command, s.args ?? [], { env: { ...process.env, ...(s.env ?? {}) }, stdio: ['pipe', 'pipe', 'inherit'] });
  let ids = 0;
  /** @type {Map<number, (m: any) => void>} */
  const waiting = new Map();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const m = JSON.parse(line);
    if (m.method === 'notifications/progress') trace('progress', { progress: m.params?.progress });
    else if (m.id !== undefined && waiting.has(m.id)) {
      const done = /** @type {(m: any) => void} */ (waiting.get(m.id));
      waiting.delete(m.id);
      done(m);
    }
  });
  const write = (/** @type {object} */ m) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  return {
    child,
    /** @param {string} method @param {object} params @returns {Promise<any>} */
    request(method, params) {
      const id = ++ids;
      return new Promise((resolve, reject) => {
        waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
        write({ id, method, params });
      });
    },
    /** @param {string} method */
    notify: (method) => write({ method }),
    close: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve(undefined);
        child.once('exit', () => resolve(undefined));
        child.stdin.end();
      }),
  };
}

/** Writes heartbeats for a tool call until `until` settles, and resolves with its value. @template T @param {{ id: string, name: string }} tool @param {Promise<T>} until */
async function beating(tool, until) {
  const t0 = Date.now();
  let n = 0;
  const beat = () =>
    out(
      JSON.stringify({
        type: 'tool_progress',
        tool_use_id: `${tool.id}-heartbeat-${n++}`,
        tool_name: tool.name,
        parent_tool_use_id: tool.id,
        elapsed_time_seconds: Math.round((Date.now() - t0) / 1000),
        heartbeat: true,
        session_id: sessionId,
        uuid: randomUUID(),
      }),
    );
  const timer = setInterval(beat, HEARTBEAT_MS);
  try {
    return await until;
  } finally {
    clearInterval(timer);
  }
}

/** Until the trace folder has `go`. */
const gate = () =>
  new Promise((resolve) => {
    const look = setInterval(() => {
      if (!TRACE || existsSync(join(TRACE, 'go'))) {
        clearInterval(look);
        resolve(undefined);
      }
    }, 20);
  });

/** The client for the server this turn was given, or none. */
function client() {
  if (!server) return null;
  return server.type === 'http' ? connectHttp(server) : connect(server);
}

const mcp = client();
if (mcp !== null) {
  if (mcp.child) trace('shim', { pid: mcp.child.pid });
  const init = await mcp.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: VERSION } });
  mcp.notify('notifications/initialized');
  const list = await mcp.request('tools/list', {});
  trace('mcp', { protocolVersion: init.protocolVersion, name: init.serverInfo?.name, tools: list.tools.map((/** @type {any} */ t) => t.name) });
}

if (mcp !== null && (scenario === 'child' || scenario === 'here')) {
  const r = await mcp.request('tools/call', {
    name: 'start_agent',
    arguments: { task: 'Change the files. standin:edit', ...(scenario === 'here' ? { here: true } : {}) },
  });
  trace('started', { text: r.content?.[0]?.text ?? null, isError: r.isError === true });
}
if (mcp !== null && TRACE && scenario === 'calls' && existsSync(join(TRACE, 'calls.json'))) {
  const calls = JSON.parse(readFileSync(join(TRACE, 'calls.json'), 'utf8'));
  rmSync(join(TRACE, 'calls.json'));
  const answers = [];
  for (const { name, args } of calls) {
    const r = await mcp.request('tools/call', { name, arguments: args });
    answers.push({ name, text: r.content?.[0]?.text ?? '', isError: r.isError === true });
  }
  trace('called', { answers });
}
if (scenario === 'edit') {
  trace('edit', { cwd: process.cwd(), had: readFileSync('a.txt', 'utf8'), message });
  appendFileSync('a.txt', 'three\n');
  appendFileSync('b.txt', 'new\n');
}
const plain = ['plain', 'child', 'here', 'edit', 'calls'].includes(scenario);
const RECORDING = { deny: 'permission-deny', allow: 'permission-allow', gate: 'permission-allow' };
// A temporary agent and its parent each keep the id they were started with, as two real sessions do, and a transcript
// by it where Claude Code keeps one.
const own = ['child', 'edit'].includes(scenario) && argv.includes('--session-id') ? argv[argv.indexOf('--session-id') + 1] : null;
if (own) {
  const project = join(process.env.HOME ?? '', '.claude', 'projects', '-standin');
  mkdirSync(project, { recursive: true });
  appendFileSync(join(project, `${own}.jsonl`), `${scenario}\n`);
}
const lines = recorded(RECORDING[scenario] ?? 'model-effort').map((l) => (own ? l.replace(/"session_id":"[^"]*"/g, `"session_id":"${own}"`) : l));
const events = lines.map((l) => JSON.parse(l));
sessionId = events.find((e) => e.session_id)?.session_id ?? '';
if (plain || !mcp) {
  for (const l of lines) out(l);
} else {
  // The Bash call the recorded turn asked about, and where its message ends: the prompt comes there.
  const asked = events.findIndex((e) => e.type === 'assistant' && e.message?.content?.some((/** @type {any} */ c) => c.type === 'tool_use'));
  const call = events[asked].message.content.find((/** @type {any} */ c) => c.type === 'tool_use');
  const cut = events.findIndex((e, i) => i > asked && e.event?.type === 'message_stop') + 1;
  for (const l of lines.slice(0, cut)) out(l);
  if (scenario !== 'deny') {
    const r = await mcp.request('tools/call', { name: 'show_block', arguments: { block: BLOCK } });
    trace('block', { text: r.content?.[0]?.text ?? null, isError: r.isError === true });
  }
  const answer = mcp.request('tools/call', {
    name: 'permission_prompt',
    arguments: { tool_name: call.name, input: call.input, tool_use_id: call.id },
    _meta: { progressToken: `${call.id}-permission` },
  });
  const r = await beating(call, answer);
  const decision = JSON.parse(r.content[0].text);
  trace('decision', { decision, asked: call.input });
  if (scenario === 'gate' && decision.behavior === 'allow') {
    trace('gate');
    await beating(call, gate());
  }
  for (const l of lines.slice(cut)) out(l);
}
await mcp?.close();
trace('end');
process.exit(0);
