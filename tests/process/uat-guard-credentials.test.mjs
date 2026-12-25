// #2748: what of the runner’s own environment reaches a UAT run’s agents, on real shells in temp folders. Every
// credential here is made up, and no ssh agent of the person’s is asked anything.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { guardHere, preflightRun } from '../../tools/uat/github-guard.mjs';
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

test('#2748 a credential of the runner’s that nobody named doesn’t reach an agent, and what a run needs does', () => {
  const theirs = { SOME_SERVICE_TOKEN: 'made-up', AWS_SECRET_ACCESS_KEY: 'made-up', GH_HOST_TOKEN: 'made-up', CLAUDE_CODE_MESSAGING_TOKEN: 'made-up' };
  const { env, workspace, dir } = run({}, { ...theirs, CODEX_HOME: '/nonexistent/codex', HTTPS_PROXY: 'http://127.0.0.1:9', LC_ALL: 'C' });
  for (const name of Object.keys(theirs)) assert.equal(inShell(env, name), '', name);
  assert.equal(inShell(env, 'CODEX_HOME'), '/nonexistent/codex');
  assert.equal(inShell(env, 'HTTPS_PROXY'), 'http://127.0.0.1:9');
  assert.equal(inShell(env, 'LC_ALL'), 'C');
  assert.doesNotThrow(() => preflightRun({ seed: null }, workspace, dir, env));
});

test('#2748 `- github: real` hands over GitHub’s variables, and no other service’s', () => {
  const { env } = run({ github: 'real' }, { GITHUB_TOKEN: 'made-up', AWS_SECRET_ACCESS_KEY: 'made-up' });
  assert.equal(inShell(env, 'GITHUB_TOKEN'), 'made-up');
  assert.equal(inShell(env, 'AWS_SECRET_ACCESS_KEY'), '');
});

test('#2748 a login profile that gives an agent’s shell a credential stops the run, naming it and never its value', () => {
  for (const [name, scenario] of [
    ['AWS_SECRET_ACCESS_KEY', {}],
    ['SSH_AUTH_SOCK', {}],
    ['GITHUB_TOKEN', {}],
    ['AWS_SECRET_ACCESS_KEY', { github: 'real' }],
    ['AWS_SECRET_ACCESS_KEY', { seed: 'git-remote' }],
  ]) {
    const { env, workspace, dir, home } = run(scenario);
    writeFileSync(join(home, '.profile'), `export ${name}=made-up-value\n`);
    assert.throws(
      () => preflightRun({ seed: null, ...scenario }, workspace, dir, env),
      (e) => e.message.startsWith(`The agent’s shell has ${name}, which a run keeps from its agents`) && !e.message.includes('made-up-value'),
      `${name} ${JSON.stringify(scenario)}`,
    );
  }
});

test('#2748 a profile’s ssh agent doesn’t stop a run with a host, whose agents’ shells drop it, and a harness’s own key stops none', () => {
  const { env, workspace, dir, home } = run({ onHosts: true });
  writeFileSync(join(home, '.profile'), `export SSH_AUTH_SOCK=${SOCKET} ANTHROPIC_API_KEY=made-up\n`);
  assert.doesNotThrow(() => preflightRun({ seed: null, onHosts: true }, workspace, dir, env));
});

test('#2748 a profile’s names that only look like a credential’s stop no run, and a key passphrase does', () => {
  const { env, workspace, dir, home } = run();
  writeFileSync(join(home, '.profile'), 'export TOKENIZERS_PARALLELISM=false MAX_THINKING_TOKENS=1000 CLAUDE_CODE_MAX_OUTPUT_TOKENS=1000\n');
  assert.doesNotThrow(() => preflightRun({ seed: null }, workspace, dir, env));
  writeFileSync(join(home, '.profile'), 'export GPG_PASSPHRASE=made-up GITHUB_PAT=made-up POSTBOX_MADE_UP_TOKEN=made-up\n');
  assert.throws(() => preflightRun({ seed: null }, workspace, dir, env), /has GITHUB_PAT, GPG_PASSPHRASE, POSTBOX_MADE_UP_TOKEN, which/);
});

test('#2748 a credential in the person’s Claude Code settings stops the run, and Claude Code’s own sign-in there doesn’t', () => {
  const { env, workspace, dir, home } = run();
  mkdirSync(join(home, '.claude'));
  const settings = (more) => writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: more }));
  settings({ AWS_SECRET_ACCESS_KEY: 'made-up-value' });
  assert.throws(
    () => preflightRun({ seed: null }, workspace, dir, env),
    (e) => /settings give every agent AWS_SECRET_ACCESS_KEY, which/.test(e.message) && !e.message.includes('made-up-value'),
  );
  settings({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_SECRET_ACCESS_KEY: 'made-up', ANTHROPIC_API_KEY: 'made-up' });
  assert.doesNotThrow(() => preflightRun({ seed: null }, workspace, dir, env));
});

test('#2748 the live harness checks’ own process drops what a run withholds, and keeps what it needs', () => {
  const env = { PATH: '/bin', CODEX_HOME: '/c', SOME_SERVICE_TOKEN: 'made-up', SSH_AUTH_SOCK: SOCKET, GITHUB_TOKEN: 'made-up' };
  guardHere(env, '/r');
  assert.ok(!('SOME_SERVICE_TOKEN' in env));
  assert.deepEqual([env.SSH_AUTH_SOCK, env.GITHUB_TOKEN, env.PATH, env.CODEX_HOME], ['', '', '/bin', '/c']);
});
