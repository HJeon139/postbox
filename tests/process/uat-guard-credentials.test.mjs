// #2748: what of the runner’s own environment reaches a UAT run’s agents, on real shells in temp folders. Every
// credential here is made up, and no ssh agent of the person’s is asked anything.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runEnv } from '../../tools/uat/run-env.mjs';
import { makeWorkspace } from '../../tools/uat/workspace.mjs';
import { tempDir } from '../temp-dirs.mjs';

const SOCKET = '/nonexistent/made-up-2748-agent.sock';

/** A run made as the runner makes it, over a person’s environment with more in it. */
function run(scenario = {}, more = {}) {
  const dir = tempDir('postbox-uat-credentials-');
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  const paths = { workspace, streams: join(dir, 'streams'), kiroStreams: '', agyStreams: '', codexStreams: '' };
  const whole = { seed: null, skills: 'on', ...scenario };
  makeWorkspace(whole, paths, dir);
  const from = { PATH: process.env.PATH, HOME: tempDir('postbox-uat-credentials-home-'), SHELL: '/bin/sh', ...more };
  const env = { ...from, ...runEnv({ gate: { env: {} }, paths, scenario: whole, dir, faults: null, from }) };
  return { dir, workspace, env, home: from.HOME };
}
/** A variable in an agent’s shell, which reads its profile and then, as Claude Code’s does, the run’s env file. */
const inShell = (env, name) =>
  spawnSync('/bin/sh', ['-lc', `[ -n "$CLAUDE_ENV_FILE" ] && . "$CLAUDE_ENV_FILE"; printf %s "$${name}"`], { env, encoding: 'utf8', timeout: 20_000 }).stdout;

test('#2748 an agent’s shell has no ssh agent, in a run with a host too, where Postbox keeps it', () => {
  const plain = run({}, { SSH_AUTH_SOCK: SOCKET });
  assert.equal(inShell(plain.env, 'SSH_AUTH_SOCK'), '');
  const hosted = run({ onHosts: true }, { SSH_AUTH_SOCK: SOCKET });
  assert.equal(hosted.env.SSH_AUTH_SOCK, SOCKET, 'Postbox’s own ssh to the host needs it');
  assert.equal(inShell(hosted.env, 'SSH_AUTH_SOCK'), '');
  const real = run({ github: 'real' }, { SSH_AUTH_SOCK: SOCKET });
  assert.equal(inShell(real.env, 'SSH_AUTH_SOCK'), SOCKET, '`- github: real` hands it over');
});
