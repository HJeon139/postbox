#!/usr/bin/env node
// The input tokens of one standing-ask reader call on each path, with no model or sign-in (#2310; designs/architecture/
// walk-away-uat.md, “What stays in front of agents”). The reader’s fullest prompt goes through the real CLI as the
// reader calls it, Claude Code through claudeOnce and Codex through tryCodex’s ask, to a fake endpoint on 127.0.0.1
// that records it and answers fixed JSON, in a temp HOME with a placeholder key. Tokens are characters ÷ 4: no
// tokenizer is at hand. agy can’t be pointed at another endpoint, so Antigravity isn’t measured.
//
// Usage: node tools/standing-reader-cost.mjs [claude] [codex]   (both when none is named)

import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findClaude } from '../server/adapters/claude-bin.mjs';
import { findCodex } from '../server/adapters/codex-models.mjs';
import { tryCodex } from '../server/adapters/codex-try.mjs';
import { listProcesses } from '../server/adapters/process-group.mjs';
import { claudeOnce } from '../server/claude-once.mjs';
import { PLACES } from '../server/standing-kept.mjs';
import { READ_CHARS, readerPrompt } from '../server/standing-prompt.mjs';
import { claudeProbeEnv, claudeRequestOk } from './conformance/claude.mjs';
import { codexConfigToml } from './conformance/codex-config.mjs';
import { startFake } from './conformance/fake-responses.mjs';
import { withProbeHome } from './conformance/probe-home.mjs';
import { sandboxEnv } from './conformance/sandbox-env.mjs';

/** The reader’s fullest input, as the design bounds it. */
export const FULL = { kept: PLACES, sentence: 160, said: READ_CHARS, agent: 1_500 };
/** The models each path reads with: the newest low-cost one of its vendor that Postbox lists. */
const MODELS = { claude: 'claude-haiku-5-5', codex: 'gpt-6-luna' };
/** The fake’s fixed answer: a reader’s answer that keeps and drops nothing. */
export const REPLY = '{"keep":[],"drop":[]}';
/** How long a CLI may take against the fake, which answers at once. */
const CALL_MS = 60_000;

/** `n` characters of plain sentences, ending with one’s end. @param {number} n @param {string} what */
export function sentences(n, what) {
  const one = `Please keep the ${what} short, plain and checked before anyone calls it done. `;
  return `${one.repeat(Math.ceil(n / one.length)).slice(0, n - 1)}.`;
}

/** The reader’s prompt at its fullest, built by Postbox’s own readerPrompt. */
export function fullPrompt() {
  const kept = Array.from({ length: FULL.kept }, (_, i) => ({
    id: `it_kept${String(i).padStart(2, '0')}`,
    kept: { as: 'request', sentence: sentences(FULL.sentence, `kept item ${i}`) },
  }));
  const agent = { id: 'it_agent', kind: 'agent', handle: 'lead', text: sentences(FULL.agent, 'agent message') };
  const text = sentences(FULL.said, 'person’s words');
  const piece = { it: { id: 'it_said', kind: 'said', text }, p: 1, from: 0, to: text.length, text };
  return readerPrompt('cost', [piece], agent, kept, PLACES);
}

/** A part’s text, whether a string or a list of parts with text. @param {unknown} v @returns {string} */
function textOf(v) {
  if (typeof v === 'string') return v;
  if (!Array.isArray(v)) return '';
  return v.map((p) => textOf(typeof p === 'string' ? p : (p?.text ?? p?.content ?? ''))).join('\n');
}

/**
 * The characters of a request the model reads: its system prompt or instructions, its messages or input, and its
 * tools as sent. Works for a Messages request (system, messages) and a Responses one (instructions, input).
 * @param {any} body
 */
export function readChars(body) {
  const system = textOf(body?.system) + textOf(body?.instructions);
  const turns = textOf(body?.messages) + textOf(body?.input);
  const tools = Array.isArray(body?.tools) && body.tools.length ? JSON.stringify(body.tools).length : 0;
  return { system: system.length, turns: turns.length, tools, all: system.length + turns.length + tools };
}

/** Characters ÷ 4, rounded up. @param {number} chars */
export const tokensOf = (chars) => Math.ceil(chars / 4);

/** One server-sent event of the Messages API. @param {any} data */
const sse = (data) => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;

/** The Messages answer to one request: REPLY, streamed when the request asked for a stream. @param {any} body */
function messagesAnswer(body) {
  const message = { id: 'msg_cost', type: 'message', role: 'assistant', model: String(body?.model ?? ''), stop_sequence: null };
  const usage = { input_tokens: 1, output_tokens: 1 };
  const whole = { ...message, content: [{ type: 'text', text: REPLY }], stop_reason: 'end_turn', usage };
  if (!body?.stream) return { type: 'application/json', text: JSON.stringify(whole) };
  const events = [
    { type: 'message_start', message: { ...message, content: [], stop_reason: null, usage } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: REPLY } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ];
  return { type: 'text/event-stream', text: events.map(sse).join('') };
}

/** A fake Messages endpoint on 127.0.0.1 that records each request and answers REPLY. */
async function fakeMessages() {
  /** @type {{ path: string, body: any, authOk: boolean }[]} */
  const seen = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        body = null; // not JSON: recorded as null, and counted as nothing
      }
      seen.push({ path: String(req.url), body, authOk: claudeRequestOk(req.headers) });
      if (req.method !== 'POST' || !String(req.url).startsWith('/v1/messages')) {
        res.writeHead(404).end();
        return;
      }
      const out = messagesAnswer(body);
      res.writeHead(200, { 'content-type': out.type }).end(out.text);
    });
  });
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => ok(undefined));
  });
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  const close = async () => {
    server.closeAllConnections();
    await new Promise((ok) => server.close(() => ok(undefined)));
  };
  return { baseUrl: `http://127.0.0.1:${port}`, seen, close };
}

/** Claude Code’s path: claudeOnce, with its own arguments, in the probe’s temp HOME. @param {string} bin @param {string} prompt */
export function claudePath(bin, prompt) {
  return withProbeHome(async ({ home }) => {
    const fake = await fakeMessages();
    try {
      const env = { ...claudeProbeEnv(home, fake.baseUrl), CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
      /** @type {Promise<unknown>[]} */
      const exits = [];
      const spawnHere = (/** @type {string} */ cmd, /** @type {string[]} */ args, /** @type {any} */ opts) => {
        const child = spawn(cmd, args, { ...opts, cwd: home, env });
        exits.push(new Promise((ok) => child.once('close', ok)));
        return child;
      };
      const said = await claudeOnce(bin, prompt, { model: MODELS.claude, timeoutMs: CALL_MS, spawnImpl: /** @type {any} */ (spawnHere) });
      // claudeOnce answers once the result is printed; the CLI still writes its HOME until it exits.
      await Promise.all(exits);
      return { answered: said?.text ?? null, seen: fake.seen.filter((r) => r.path.startsWith('/v1/messages')) };
    } finally {
      await fake.close();
    }
  });
}

/** Codex’s path: tryCodex’s ask at low effort, as tries.ask runs it, in the probe’s temp HOME. @param {string} bin @param {string} prompt */
export function codexPath(bin, prompt) {
  return withProbeHome(async ({ home, codexHome }) => {
    const fake = await startFake({ text: REPLY });
    try {
      await writeFile(join(codexHome, 'config.toml'), codexConfigToml(fake.baseUrl));
      const env = sandboxEnv({ home, codexHome, placeholder: true });
      const spawnHere = (/** @type {string} */ cmd, /** @type {string[]} */ args, /** @type {any} */ opts) => spawn(cmd, args, { ...opts, env });
      const on = { cwd: home, signal: AbortSignal.timeout(CALL_MS), ask: { prompt, effort: 'low' } };
      const adapter = { bin, spawn: spawnHere, kill: process.kill, list: listProcesses };
      const answered = await tryCodex(adapter, MODELS.codex, on).catch((e) => `failed: ${e.message}`);
      return { answered, seen: fake.seen.filter((r) => r.path.endsWith('/responses')) };
    } finally {
      await fake.close();
    }
  });
}

const PATHS = {
  claude: { name: `Claude Code (claudeOnce, ${MODELS.claude})`, bin: findClaude, run: claudePath },
  codex: { name: `Codex (tries.ask at low effort, ${MODELS.codex})`, bin: findCodex, run: codexPath },
};

/** Measures each path named, and prints what each request cost. @param {string[]} names */
async function main(names) {
  const prompt = fullPrompt();
  console.log(`The reader’s prompt: ${prompt.length} characters, about ${tokensOf(prompt.length)} tokens (characters ÷ 4).`);
  console.log('Not measured: Antigravity. agy can’t be pointed at another model endpoint, and reads only with a Google sign-in.');
  let failed = false;
  for (const key of names) {
    const path = PATHS[/** @type {keyof typeof PATHS} */ (key)];
    if (!path) throw new Error(`No path “${key}”: name claude or codex.`);
    const bin = path.bin();
    if (!bin) {
      console.log(`${path.name}: not measured, its CLI isn’t installed here.`);
      continue;
    }
    const { answered, seen } = await path.run(bin, prompt);
    const held = seen.filter((r) => JSON.stringify(r.body ?? '').includes('<said-cost>'));
    if (!held.length) failed = true;
    console.log(`\n${path.name}: ${seen.length} model request(s), ${held.length} with the prompt; the CLI answered ${JSON.stringify(answered)}`);
    for (const [i, r] of seen.entries()) {
      const c = readChars(r.body);
      const tokens = `system ${tokensOf(c.system)}, messages ${tokensOf(c.turns)}, tools ${tokensOf(c.tools)}`;
      console.log(`  request ${i + 1}: ${c.all} characters, about ${tokensOf(c.all)} input tokens (${tokens}); placeholder key only: ${r.authOk}`);
    }
  }
  process.exitCode = failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const named = process.argv.slice(2);
  await main(named.length ? named : Object.keys(PATHS));
}
