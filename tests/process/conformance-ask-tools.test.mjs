// #2505: the advisor’s Codex tools check, end to end, against stand-ins for codex: Node scripts that speak just enough
// of the app-server to take one turn, answering an ask’s isolated thread from #2506, and send the fake Responses
// endpoint the tools they would offer. One keeps exec_command whatever the switches say, as Codex 0.179 kept
// `unified_exec` on under `features.unified_exec=false`; the other drops each tool its switch turns off. The check must
// fail the first and pass the second, and the stand-in must have been started with the ask’s own switches,
// ADVISOR_OFF, from tryCodex.

import assert from 'node:assert/strict';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ADVISOR_OFF } from '../../server/adapters/codex-try.mjs';
import { codexAskToolsCheck } from '../../tools/conformance/codex-ask-tools.mjs';
import { tempDir } from '../temp-dirs.mjs';

/**
 * A codex stand-in that offers update_plan, and exec_command, write_stdin, shell, multi_agent_v1.spawn_agent and
 * goals.create_goal unless `honors` and their switch is off. It writes the arguments it was started with to `argsFile`. It sends the placeholder as its Authorization, or
 * `auth` in its place. @param {string} dir @param {boolean} honors @param {string} [auth]
 */
function standIn(dir, honors, auth) {
  const bin = join(dir, honors ? 'codex-honors-switches' : 'codex-keeps-exec');
  const argsFile = join(dir, 'args.json');
  const script = `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(args));
const on = (f) => !(${honors} && args.includes('features.' + f + '=false'));
const fn = (name) => ({ type: 'function', name });
const ns = (name, tools) => ({ type: 'namespace', name, tools });
const tools = [fn('update_plan'), ...(on('unified_exec') ? [fn('exec_command'), fn('write_stdin')] : []), ...(on('shell_tool') ? [fn('shell')] : [])];
if (on('multi_agent')) tools.push(ns('multi_agent_v1', [fn('spawn_agent')]));
if (on('goals')) tools.push(ns('goals', [fn('create_goal')]));
const url = readFileSync(process.env.CODEX_HOME + '/config.toml', 'utf8').match(/base_url = "(.+)"/)[1];
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ id: m.id, result: { userAgent: 'postbox/0.179.0 (Stand-in OS 1.0; test) unknown' } });
  if (m.method === 'thread/start') send({ id: m.id, result: { isolatedDynamicTools: m.params.isolatedDynamicTools, thread: { id: 'thread-1', environments: [] } } });
  if (m.method !== 'turn/start') return;
  send({ id: m.id, result: { turn: { id: 'turn-1' } } });
  const headers = { 'content-type': 'application/json', authorization: ${auth ? JSON.stringify(auth) : "'Bearer ' + process.env.POSTBOX_CONFORMANCE_PLACEHOLDER"} };
  await fetch(url + '/responses', { method: 'POST', headers, body: JSON.stringify({ model: m.params.model, input: [], tools }) });
  send({ method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'completed' } } });
});
`;
  writeFileSync(bin, script);
  chmodSync(bin, 0o755);
  return { bin, args: () => JSON.parse(readFileSync(argsFile, 'utf8')) };
}

test('a Codex that keeps exec_command under the ask’s switches fails the check, though it was given them', async () => {
  const codex = standIn(tempDir('conformance-ask-tools-'), false);
  const [result, , agents] = await codexAskToolsCheck({ bin: codex.bin });
  const all = 'update_plan, exec_command, write_stdin, shell, multi_agent_v1.spawn_agent, goals.create_goal';
  assert.equal(result.ok, false);
  assert.equal(result.detail, `it offers exec_command, write_stdin, shell (all: ${all})`);
  assert.deepEqual(agents, {
    name: 'an advisor’s ask offers no agent-spawning or goal tool',
    ok: false,
    detail: `it offers multi_agent_v1.spawn_agent, goals.create_goal (all: ${all})`,
  });
  const args = codex.args().join(' ');
  for (let i = 0; i < ADVISOR_OFF.length; i += 2) assert.ok(args.includes(`${ADVISOR_OFF[i]} ${ADVISOR_OFF[i + 1]}`), ADVISOR_OFF[i + 1]);
});

test('a Codex that drops each tool its switch turns off passes, and the check lists what it offered', async () => {
  const codex = standIn(tempDir('conformance-ask-tools-'), true);
  const [result, auth, agents] = await codexAskToolsCheck({ bin: codex.bin });
  assert.deepEqual(result, { name: 'an advisor’s ask offers no shell, exec or file-reading tool', ok: true, detail: '1 request(s), tools: update_plan' });
  assert.equal(auth.ok, true, auth.detail);
  assert.deepEqual(agents, { name: 'an advisor’s ask offers no agent-spawning or goal tool', ok: true, detail: '1 request(s), tools: update_plan' });
  assert.ok(codex.args().includes('features.unified_exec=false'));
  assert.ok(codex.args().includes('features.multi_agent=false'));
});

test('an ask that sends the fake any Authorization but the placeholder fails, though its tools are harmless', async () => {
  const codex = standIn(tempDir('conformance-ask-tools-'), true, 'Bearer not-the-placeholder');
  const [result, auth] = await codexAskToolsCheck({ bin: codex.bin });
  assert.equal(result.ok, true, result.detail);
  assert.deepEqual(auth, { name: 'the fake was sent only the placeholder', ok: false, detail: '1 of 1 request(s) had another Authorization' });
});
