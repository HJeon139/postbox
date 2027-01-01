// A stand-in for `agy` on a remote host, for tests/integration/remote-agy.test.mjs (#2315). It plays a headless turn as
// a spike of agy 1.5.31 on a Linux host showed the real one to, on 15 December 2026. It writes its events, and every
// line it wrote to stdout, under POSTBOX_STANDIN_TRACE.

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

// The message arrives as one JSON line on stdin, and it exits 0 once the turn is done, as the spike showed.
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
// An unknown --conversation ends the run with exit 1 before any init, as the spike showed.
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

/**
 * The hook’s word on a call, as agy takes it: it runs the hook with `sh -c`, and an answer that isn’t a decision lets
 * the call run, since agy fails open. It waits without blocking, so SIGINT still lands.
 */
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
  // A refused call ends in ERROR with the spike’s message, and the turn goes on.
  if (decision === 'deny')
    step({ ...s, state: 'ERROR', tool_info: { name, parameters, error: { type: 'TOOL_ERROR', message: `tool call denied by pre-tool hook: ${reason}` } } });
  else step({ ...s, state: 'DONE', tool_info: { name, parameters, output: String((await run()) ?? '') } });
  kept.step += 1;
  return decision !== 'deny';
}

await call('initialize', {});
trace({ ev: 'mcp', tools: /** @type {any} */ (await call('tools/list', {})).result.tools.map((/** @type {any} */ t) => t.name) });
// The message says what to do, one word each: `remember:<word>`, `recall`, `block` (show_block through the server),
// `touch:<file>` (a routine command), `run:<file>` (the same through `sh -c`, which isn’t routine), `gate` (writes
// until `go` is in the trace folder), `quota` (ends as the turn out of quota that tests/agy-quota-stderr.test.mjs
// records did: a result whose status is ERROR, and the quota on stderr), and #2880’s network give-up endings
// (`giveup-hang`, `giveup-hang-silent`, `giveup-exit`, `slow-retry`, `giveup-continue`, `giveup-continue-late`).
for (const word of said.match(
  /\b(?:remember:\w+|recall|block|(?:touch|run):[\w.-]+|quota|gate|giveup-hang-silent|giveup-hang|giveup-exit|slow-retry|giveup-continue-late|giveup-continue)(?=\s|$)/g,
) ?? []) {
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
  } else if (what === 'giveup-hang' || what === 'giveup-hang-silent') {
    step({ step_index: kept.step++, state: 'DONE', step_type: 'error_message', duration_seconds: 0 });
    step({ step_index: kept.step++, state: 'DONE', step_type: 'error_message' });
    trace({ ev: what });
    if (what === 'giveup-hang-silent') {
      process.removeAllListeners('SIGINT');
      process.on('SIGINT', () => {
        trace({ ev: 'sigint' });
        process.exit(130);
      });
    } else {
      process.removeAllListeners('SIGINT');
      process.on('SIGINT', () => {
        trace({ ev: 'sigint' });
        result({ status: 'ERROR', response: '', error: 'agent executor error: request failed' });
        process.exit(1);
      });
    }
    await new Promise(() => {});
  } else if (what === 'giveup-exit') {
    step({ step_index: kept.step++, state: 'DONE', step_type: 'error_message', duration_seconds: 0 });
    step({ step_index: kept.step++, state: 'DONE', step_type: 'error_message' });
    writeFileSync(file, JSON.stringify(kept));
    result({ status: 'ERROR', response: '', error: 'agent executor error: gave up' });
    mcp?.stdin.end();
    trace({ ev: 'end' });
    process.exit(1);
  } else if (what === 'slow-retry') {
    step({ step_index: kept.step++, state: 'DONE', step_type: 'error_message', duration_seconds: 0 });
    await new Promise((r) => setTimeout(r, 450));
    step({ step_index: kept.step++, state: 'DONE', step_type: 'error_message', duration_seconds: 0 });
    await new Promise((r) => setTimeout(r, 450));
    say('Recovered on host. ');
  } else if (what === 'giveup-continue') {
    // At once: a pause here races the test's short wait on a busy computer. The quiet that must not count comes after.
    step({ step_index: kept.step++, state: 'DONE', step_type: 'error_message' });
    say('Continued on host. ');
    await new Promise((r) => setTimeout(r, 450));
  } else if (what === 'giveup-continue-late') {
    step({ step_index: kept.step++, state: 'DONE', step_type: 'error_message', duration_seconds: 0 });
    step({ step_index: kept.step++, state: 'DONE', step_type: 'error_message' });
    trace({ ev: 'giveup-continue-late' });
    await new Promise((r) => setTimeout(r, 350));
    say('Continued while disconnected. ');
    trace({ ev: 'continued-late' });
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
