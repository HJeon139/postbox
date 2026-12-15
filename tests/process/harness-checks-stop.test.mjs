// Stopping the live harness checks (tools/harness-checks.mjs, #2304) stops their agents, which would go on spending with
// nobody to read them. A stand-in for the Claude Code CLI takes the turn and never answers, so nothing is spent here.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { groupIdOk, signalGroupId } from '../../shared/signal-group.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'pb-test-harness-stop-'));
const CLI = `#!/bin/sh
case "$*" in *--version*) echo "2.1.339 (Claude Code)"; exit 0;; esac
echo $$ >> "${dir}/agents"
exec sleep 300
`;
/** The stand-ins that took a turn. */
const agents = () => (existsSync(join(dir, 'agents')) ? readFileSync(join(dir, 'agents'), 'utf8').trim().split('\n').map(Number).filter(groupIdOk) : []);
const alive = (/** @type {number} */ pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
after(() => {
  for (const pid of agents().filter(alive)) process.kill(pid, 'SIGKILL');
  rmSync(dir, { recursive: true, force: true });
});

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  server.close();
  return port;
}

for (const [how, stop] of /** @type {[string, (pid: number) => unknown][]} */ ([
  ['Ctrl-C, which the terminal sends to the whole group', (pid) => signalGroupId(pid, 'SIGINT', process.kill)],
  ['a signal to the command alone', (pid) => process.kill(pid, 'SIGTERM')],
]))
  test(`the checks’ agents stop with them: ${how}`, { timeout: 60_000 }, async () => {
    writeFileSync(join(dir, 'claude'), CLI);
    chmodSync(join(dir, 'claude'), 0o755);
    const temp = join(dir, 'tmp');
    mkdirSync(temp, { recursive: true });
    const before = agents().length;
    const command = spawn(process.execPath, ['tools/harness-checks.mjs', 'claude-code', '--checks', 'answers', '--port', String(await freePort())], {
      cwd: ROOT,
      detached: true, // a group of its own, as a terminal gives a command
      stdio: 'ignore',
      env: { ...process.env, POSTBOX_CLAUDE_BIN: join(dir, 'claude'), POSTBOX_UAT_RUNS: join(dir, 'runs'), TMPDIR: temp },
    });
    const ended = once(command, 'close');
    while (agents().length === before && command.exitCode === null) await new Promise((r) => setTimeout(r, 50));
    assert.ok(agents().length > before, 'an agent works');
    stop(Number(command.pid));
    const [code] = await ended;
    assert.notEqual(code, 0, 'a run cut short is no pass');
    assert.deepEqual(agents().filter(alive), []);
    assert.deepEqual(
      readdirSync(temp).filter((f) => f.startsWith('postbox-harness-')),
      [],
      'its temp folder goes too',
    );
  });
