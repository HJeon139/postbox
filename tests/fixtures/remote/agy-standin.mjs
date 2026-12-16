// A stand-in for `agy` on a remote host, for tests/integration/remote-agy.test.mjs (#2315). It isn’t Antigravity: it plays a
// headless turn’s part as a spike on a Linux host showed the real one to (agy 1.5.31, 15 December 2026):
// - its message is one line on stdin, { event: 'user', message: { content } }, and it exits 0 once the turn is done;
// - it reads the workspace plugin of the folder it starts in, starts the plugin’s server there as a child, closes that
//   server’s stdin at the end, and passes both the server and the hook its own environment;
// - before each tool call it runs the plugin’s hook with `sh -c`, with the call on stdin. A hook that
//   answers anything but a decision is ignored, so the call runs: agy fails open;
// - a refused call ends in ERROR with “tool call denied by pre-tool hook: …”, and the turn goes on;
// - --conversation with an id it doesn’t have ends the run with `conversation "<id>" not found`, exit 1, before any init;
// - SIGINT writes a result with status ERROR and exits 1.
// The message says what to do, one thing a word: `remember:<word>`, `recall`, `block` (show_block through the server),
// `touch:<file>` (a routine command that makes that file where it starts), `run:<file>` (the same through `sh -c`, which isn’t
// routine), `gate` (writes until `go` is in the trace folder), and `quota`
// (ends as a turn out of quota did, recorded in tests/agy-quota-stderr.test.mjs: the words on stdout, the status on stderr).
// POSTBOX_STANDIN_TRACE gets `<pid>.jsonl`, its events, and `<pid>.out.jsonl`, every line it wrote, as claude-standin.mjs’s.

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
if (argv[0] === '--version') {
  process.stdout.write('1.5.31\n');
  process.exit(0);
}
if (argv[0] === 'login') process.exit(0);

const TRACE = /** @type {string} */ (process.env.POSTBOX_STANDIN_TRACE);
const trace = (/** @type {object} */ o) => appendFileSync(join(TRACE, `${process.pid}.jsonl`), `${JSON.stringify({ at: Date.now(), ...o })}\n`);
const out = (/** @type {object} */ o) => {
  const line = `${JSON.stringify(o)}\n`;
  writeSync(1, line);
  appendFileSync(join(TRACE, `${process.pid}.out.jsonl`), line);
};
const after = (/** @type {string} */ flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);

const PLUGIN = join(process.cwd(), '.agents', 'plugins', 'postbox');
const plugin = (/** @type {string} */ name) => (existsSync(join(PLUGIN, name)) ? readFileSync(join(PLUGIN, name), 'utf8') : null);
trace({ ev: 'start', argv, cwd: process.cwd(), rules: plugin('rules/AGENTS.md'), hooks: plugin('hooks.json') !== null });

const content = JSON.parse(readFileSync(0, 'utf8')).message.content;
// Only what’s for it this turn, not the room’s facts: they list what the person said earlier, which it did then (#2310).
// They come before the messages for it, and after a block’s answer, which has no such heading.
const said = content.replace(/\[Postbox\] What’s current in this room:\n[\s\S]*?(?=\n\[Postbox\] |$)/, '');
const history = join(/** @type {string} */ (process.env.HOME), '.gemini', 'antigravity-cli', 'conversations');
mkdirSync(history, { recursive: true });
const asked = after('--conversation');
const id = asked ?? randomUUID();
const file = join(history, id);
const result = (/** @type {object} */ r) => out({ event: 'result', result: { conversation_id: id, num_turns: 1, ...r } });
if (asked && !existsSync(file)) {
  result({ status: 'ERROR', response: '', error: `conversation "${asked}" not found`, num_turns: 0 });
  process.exit(1);
}
const kept = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { word: 'nothing', step: 0 };

out({ event: 'init', conversation_id: id, init: { model: after('--model'), cwd: process.cwd(), tools: [] } });
const step = (/** @type {object} */ s) => out({ event: 'step_update', step_update: { conversation_id: id, ...s } });
let text = '';
const say = (/** @type {string} */ t) => {
  text += t;
  step({ step_index: kept.step, state: 'ACTIVE', step_type: 'agent_response', text_delta: t });
};

const servers = plugin('mcp_config.json');
const server = servers ? JSON.parse(servers).mcpServers.postbox : null;
const mcp = server ? spawn(server.command, server.args, { cwd: PLUGIN, stdio: ['pipe', 'pipe', 'ignore'] }) : null;
if (mcp) trace({ ev: 'shim', pid: mcp.pid, args: server.args });
const answers = new Map();
if (mcp) createInterface({ input: mcp.stdout }).on('line', (l) => answers.get(JSON.parse(l).id)?.(JSON.parse(l)));
let calls = 0;
const call = (/** @type {string} */ method, /** @type {object} */ params) =>
  new Promise((resolve) => {
    const n = ++calls;
    answers.set(n, resolve);
    mcp?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
  });

process.on('SIGINT', () => {
  trace({ ev: 'sigint' });
  result({ status: 'ERROR', response: text, error: 'interrupted' });
  process.exit(1);
});

/** The hook’s word on a call, as agy takes it. It waits without blocking, so SIGINT still lands. */
async function decide(/** @type {string} */ name, /** @type {object} */ args) {
  const hooks = plugin('hooks.json');
  if (!hooks) return { decision: 'allow' };
  const { command } = JSON.parse(hooks).postbox.PreToolUse[0].hooks[0];
  const hook = spawn('/bin/sh', ['-c', command], { cwd: PLUGIN, stdio: ['pipe', 'pipe', 'ignore'] });
  hook.stdin.end(
    JSON.stringify({
      hookEventName: 'PreToolUse',
      conversationId: id,
      stepIdx: kept.step,
      cwd: process.cwd(),
      workspacePaths: [process.cwd()],
      toolCall: { name, args },
    }),
  );
  let answer = '';
  hook.stdout.on('data', (b) => {
    answer += b;
  });
  await new Promise((r) => hook.on('close', r));
  trace({ ev: 'hook', name, answer });
  try {
    return JSON.parse(answer);
  } catch {
    return { decision: 'allow' };
  }
}

/** One tool call: shown, judged, then run or refused. */
async function tool(/** @type {string} */ name, /** @type {object} */ parameters, /** @type {() => unknown} */ run) {
  const s = { step_index: kept.step, step_type: 'tool', tool_name: name };
  step({ ...s, state: 'ACTIVE', tool_info: { name, parameters } });
  const { decision, reason } = await decide(name, parameters);
  if (decision === 'deny')
    step({ ...s, state: 'ERROR', tool_info: { name, parameters, error: { type: 'TOOL_ERROR', message: `tool call denied by pre-tool hook: ${reason}` } } });
  else step({ ...s, state: 'DONE', tool_info: { name, parameters, output: String((await run()) ?? '') } });
  kept.step += 1;
  return decision !== 'deny';
}

await call('initialize', {});
trace({ ev: 'mcp', tools: /** @type {any} */ (await call('tools/list', {})).result.tools.map((/** @type {any} */ t) => t.name) });
for (const word of said.match(/\b(?:remember:\w+|recall|block|(?:touch|run):[\w.-]+|quota|gate)(?=\s|$)/g) ?? []) {
  const [what, arg] = word.split(':');
  if (what === 'remember') {
    kept.word = arg;
    say('Noted. ');
  } else if (what === 'quota') {
    const error = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h31m44s.';
    result({ status: 'ERROR', response: '', error });
    writeSync(
      2,
      `a line of its own\nAGY_ERROR: ${JSON.stringify({ short_error: `RESOURCE_EXHAUSTED (code 429): ${error}`, status: 'RESOURCE_EXHAUSTED', error_code: 429 })}\n`,
    );
    process.exit(3);
  } else if (what === 'recall') say(`The word is ${kept.word}. `);
  else if (what === 'block') {
    const block = { id: 'pick', type: 'choice', version: 1, title: 'Pick', fallback: 'Pick one', prompt: 'Which?', options: [{ id: 'a', label: 'A' }] };
    const Arguments = { block };
    await tool('call_mcp_tool', { ServerName: 'postbox_postbox', ToolName: 'show_block', Arguments }, async () => {
      const r = /** @type {any} */ (await call('tools/call', { name: 'show_block', arguments: Arguments }));
      return r.result.content[0].text;
    });
  } else if (what === 'run' || what === 'touch') {
    const CommandLine = what === 'run' ? `sh -c 'touch ${arg}'` : `touch ${arg}`;
    const ran = await tool('run_command', { CommandLine }, () => spawnSync('/usr/bin/touch', [arg]).status);
    say(ran ? 'It ran. ' : 'It was refused. ');
  } else {
    trace({ ev: 'gate' });
    for (let n = 1; !existsSync(join(TRACE, 'go')); n++) {
      say(`tick ${n}. `);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}
kept.step += 1;
writeFileSync(file, JSON.stringify(kept));
result({ status: 'SUCCESS', response: text });
mcp?.stdin.end();
trace({ ev: 'end' });
