// #2748: what of the runner’s own environment reaches a UAT run’s agents, on real shells in temp folders. Every
// credential here is made up, and no ssh agent of the person’s is asked anything.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentEnv } from '../../shared/agent-env.mjs';
import { guardHere, preflightRun } from '../../tools/uat/github-guard.mjs';
import { proxyEnv } from '../../tools/uat/offline-launcher.mjs';
import { PASSED } from '../../tools/uat/passed-env.mjs';
import { startPostbox } from '../../tools/uat/postbox.mjs';
import { checkedEnv, runEnv } from '../../tools/uat/run-env.mjs';
import { makeWorkspace } from '../../tools/uat/workspace.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { freeHighPort } from './free-port.mjs';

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
  const given = { gate: { env: {} }, paths, scenario: whole, dir, faults: null, from };
  return { dir, workspace, env: runEnv(given), home: from.HOME, given };
}
/** A variable in an agent’s shell, which reads its profile and then, as Claude Code’s does, the run’s env file. */
const inShell = (env, name) =>
  spawnSync('/bin/sh', ['-lc', `[ -n "$CLAUDE_ENV_FILE" ] && . "$CLAUDE_ENV_FILE"; printf %s "$${name}"`], { env, encoding: 'utf8', timeout: 20_000 }).stdout;

/** The variable the check’s message says a login profile should test, from the message itself. */
function toldToTest(check) {
  try {
    check();
  } catch (e) {
    return /skip that there when (\w+) is set/.exec(e.message)?.[1];
  }
}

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
  writeFileSync(join(home, '.profile'), 'export TOKENIZERS_PARALLELISM=false MAX_THINKING_TOKENS=1000 CLAUDE_CODE_MAX_OUTPUT_TOKENS=1000 TOKEN_LIMIT=9\n');
  assert.doesNotThrow(() => preflightRun({ seed: null }, workspace, dir, env));
  writeFileSync(join(home, '.profile'), 'export my_service_token=made-up GPG_PASSPHRASE=made-up GITHUB_PAT=made-up POSTBOX_MADE_UP_TOKEN=made-up\n');
  assert.throws(() => preflightRun({ seed: null }, workspace, dir, env), /has GITHUB_PAT, GPG_PASSPHRASE, POSTBOX_MADE_UP_TOKEN, my_service_token, which/);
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
  for (const off of ['0', 'false']) {
    settings({ CLAUDE_CODE_USE_BEDROCK: off, AWS_SECRET_ACCESS_KEY: 'made-up' });
    assert.throws(() => preflightRun({ seed: null }, workspace, dir, env), /AWS_SECRET_ACCESS_KEY/, `the switch at ${off}`);
    settings({ CLAUDE_CODE_USE_VERTEX: off, GOOGLE_APPLICATION_CREDENTIALS: '/made-up' });
    assert.throws(() => preflightRun({ seed: null }, workspace, dir, env), /GOOGLE_APPLICATION_CREDENTIALS/, `the switch at ${off}`);
  }
  settings({ CLAUDE_CODE_USE_VERTEX: 'True', GOOGLE_APPLICATION_CREDENTIALS: '/made-up' });
  assert.doesNotThrow(() => preflightRun({ seed: null }, workspace, dir, env));
  settings({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_SECRET_ACCESS_KEY: 'made-up', ANTHROPIC_API_KEY: 'made-up' });
  assert.doesNotThrow(() => preflightRun({ seed: null }, workspace, dir, env));
});

test('#2878 a provider’s credential in the settings is excused by its own switch and no other, and none for its prefix', () => {
  const { env, workspace, dir, home } = run();
  mkdirSync(join(home, '.claude'));
  const check = (more) => {
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: more }));
    preflightRun({ seed: null }, workspace, dir, env);
  };
  const providers = { BEDROCK: 'AWS_SECRET_ACCESS_KEY', VERTEX: 'GOOGLE_APPLICATION_CREDENTIALS', FOUNDRY: 'ANTHROPIC_FOUNDRY_API_KEY' };
  for (const on of Object.keys(providers)) {
    for (const [provider, name] of Object.entries(providers)) {
      const set = () => check({ [`CLAUDE_CODE_USE_${on}`]: '1', [name]: 'made-up' });
      if (on === provider) assert.doesNotThrow(set, name);
      else assert.throws(set, new RegExp(`settings give every agent ${name}, which`), `${name} with ${on} on`);
    }
  }
  assert.throws(() => check({ ANTHROPIC_MADE_UP_TOKEN: 'made-up' }), /settings give every agent ANTHROPIC_MADE_UP_TOKEN, which/);
});

test('#2878 settings that are a named pipe stop the run at once, not waited on', () => {
  const config = tempDir('postbox-uat-credentials-pipe-');
  const { env, workspace, dir } = run({}, { CLAUDE_CONFIG_DIR: config });
  assert.equal(spawnSync('mkfifo', [join(config, 'settings.json')], { timeout: 5000 }).status, 0);
  // In a process of its own, since a read that waits can only be stopped from outside.
  const guard = new URL('../../tools/uat/github-guard.mjs', import.meta.url).href;
  const script = `import { preflightRun } from ${JSON.stringify(guard)};
try { preflightRun({ seed: null }, ${JSON.stringify(workspace)}, ${JSON.stringify(dir)}, process.env); } catch (e) { console.log(e.message); }`;
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL' });
  assert.equal(out.signal, null, 'it waited on the pipe');
  assert.match(out.stdout, /settings\.json couldn’t be read as JSON/);
});

test('#2878 every shell of the checks before a run gets what an agent gets, with none of Postbox’s recording variables', () => {
  for (const [scenario, shells] of [
    [{}, 2],
    [{ seed: 'git-remote' }, 2],
    ...(process.platform === 'darwin' ? [[{ outside: 'none' }, 3]] : []), // its sandbox is macOS’s
  ]) {
    const { env, workspace, dir } = run(scenario);
    const seen = join(dir, 'shells');
    const shell = join(dir, 'shell');
    // Notes how many recording variables it was given, and answers the check of the ways out without trying any.
    writeFileSync(
      shell,
      `#!/bin/sh
echo "shell $(env | grep -c '^POSTBOX_.*_RECORD=')" >> '${seen}'
case "$2" in *'echo tried') echo tried ;; *) exec /bin/sh "$@" ;; esac
`,
    );
    chmodSync(shell, 0o755);
    assert.ok(env.POSTBOX_UAT_RECORD, 'Postbox has them');
    preflightRun({ seed: null, ...scenario }, workspace, dir, { ...env, SHELL: shell });
    assert.equal(readFileSync(seen, 'utf8'), 'shell 0\n'.repeat(shells), JSON.stringify(scenario));
  }
});

test('#2748 the live harness checks’ own process drops what a run withholds, and keeps what it needs', () => {
  const env = { PATH: '/bin', CODEX_HOME: '/c', SOME_SERVICE_TOKEN: 'made-up', SSH_AUTH_SOCK: SOCKET, GITHUB_TOKEN: 'made-up' };
  guardHere(env, '/r');
  assert.ok(!('SOME_SERVICE_TOKEN' in env));
  assert.deepEqual([env.SSH_AUTH_SOCK, env.GITHUB_TOKEN, env.PATH, env.CODEX_HOME], ['', '', '/bin', '/c']);
});

test('#2748 settings that can’t be read as JSON stop the run, naming the file, in the folder CLAUDE_CONFIG_DIR names', () => {
  const config = tempDir('postbox-uat-credentials-config-');
  const { env, workspace, dir } = run({}, { CLAUDE_CONFIG_DIR: config });
  const file = join(config, 'settings.json');
  for (const text of ['{ "env": {}, }', '// mine\n{}', '\uFEFF{}', 'null']) {
    writeFileSync(file, text);
    assert.throws(
      () => preflightRun({ seed: null }, workspace, dir, env),
      (e) => e.message.startsWith(`${file} couldn’t be read as JSON`),
      text,
    );
  }
});

test('#2748 a profile that skips its export as the message says passes, and an agent’s shell then has none', () => {
  const { env, workspace, dir, home } = run();
  writeFileSync(join(home, '.profile'), 'export AWS_SECRET_ACCESS_KEY=made-up\n');
  const named = toldToTest(() => preflightRun({ seed: null }, workspace, dir, env));
  writeFileSync(join(home, '.profile'), `[ -n "$${named}" ] || export AWS_SECRET_ACCESS_KEY=made-up\n`);
  assert.doesNotThrow(() => preflightRun({ seed: null }, workspace, dir, env));
  assert.equal(inShell(agentEnv(env), 'AWS_SECRET_ACCESS_KEY'), '');
  // Postbox takes its recording variables out of what an agent gets, so the check’s shell has none either.
  writeFileSync(join(home, '.profile'), '[ -n "$POSTBOX_UAT_RECORD" ] || export AWS_SECRET_ACCESS_KEY=made-up\n');
  assert.throws(() => preflightRun({ seed: null }, workspace, dir, env), /AWS_SECRET_ACCESS_KEY/);
});

test('#2878 the variable the message names is one an agent’s shell has in a run that reaches nothing outside too', () => {
  const { env, workspace, dir, home } = run({ outside: 'none' });
  // The ways out aren’t tried again here: a shell that answers that check, and is the person’s for the others.
  const shell = join(dir, 'shell');
  writeFileSync(shell, `#!/bin/sh\ncase "$2" in *'echo tried') echo tried ;; *) exec /bin/sh "$@" ;; esac\n`);
  chmodSync(shell, 0o755);
  const check = () => preflightRun({ seed: null, outside: 'none' }, workspace, dir, { ...env, SHELL: shell });
  writeFileSync(join(home, '.profile'), 'export AWS_SECRET_ACCESS_KEY=made-up\n');
  const named = toldToTest(() => preflightRun({ seed: null }, workspace, dir, env));
  writeFileSync(join(home, '.profile'), `[ -n "$${named}" ] || export AWS_SECRET_ACCESS_KEY=made-up\n`);
  assert.equal(inShell(proxyEnv(agentEnv(env), 9), 'AWS_SECRET_ACCESS_KEY'), '');
  if (process.platform !== 'darwin') return; // the sandbox the check starts is macOS’s
  assert.doesNotThrow(check);
  // One the launcher takes out is no use there, and the check says so.
  writeFileSync(join(home, '.profile'), '[ -n "$POSTBOX_RUN_CLOCK" ] || export AWS_SECRET_ACCESS_KEY=made-up\n');
  assert.throws(check, /has AWS_SECRET_ACCESS_KEY, which a run keeps from its agents/);
});

test('#2748 a shell that doesn’t say what it holds stops the run', () => {
  const { env, workspace, dir } = run();
  assert.throws(() => preflightRun({ seed: null }, workspace, dir, { ...env, SHELL: '/usr/bin/true' }), /didn’t say which variables it has/);
});

test('#2748 the list of what a run gets is this one: a name added to it is a security change', () => {
  const names = `ALL_PROXY ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN ANTHROPIC_BASE_URL CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS
    CLAUDE_CONFIG_DIR CODEX_API_KEY CODEX_HOME COLORTERM GEMINI_API_KEY HOME HTTPS_PROXY HTTP_PROXY KIRO_API_KEY KIRO_HOME LANG LANGUAGE LOGNAME
    NODE_EXTRA_CA_CERTS NODE_USE_SYSTEM_CA NO_PROXY OPENAI_API_KEY OPENAI_BASE_URL PATH SHELL SSL_CERT_DIR SSL_CERT_FILE TEMP TERM TMP TMPDIR TZ USER
    USERNAME XDG_CACHE_HOME XDG_CONFIG_HOME XDG_DATA_HOME XDG_STATE_HOME all_proxy http_proxy https_proxy no_proxy`;
  assert.deepEqual([...PASSED].sort(), names.split(/\s+/));
});

test('#2748 the run’s Postbox starts, and starts again, with the checked environment and nothing of the runner’s own', async (t) => {
  const { given } = run();
  const root = tempDir('postbox-uat-credentials-server-');
  mkdirSync(join(root, 'server'));
  const names = join(root, 'names');
  // A stand-in that writes the names of its variables and answers as Postbox does.
  writeFileSync(
    join(root, 'server', 'index.mjs'),
    `import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
writeFileSync(${JSON.stringify(names)}, Object.keys(process.env).join(' '));
createServer((q, r) => r.end('{}')).listen(Number(process.argv[process.argv.indexOf('--port') + 1]), '127.0.0.1');`,
  );
  t.after(() => delete process.env.MADE_UP_2748_TOKEN);
  process.env.MADE_UP_2748_TOKEN = 'made-up';
  const postbox = await startPostbox({ root, port: await freeHighPort(), data: join(root, 'data'), env: checkedEnv(given), log: () => {} });
  t.after(() => postbox.kill());
  const has = () => readFileSync(names, 'utf8').split(' ');
  assert.ok(has().includes('POSTBOX_RUN_CLOCK') && !has().includes('MADE_UP_2748_TOKEN'), has().join(' '));
  process.env.MADE_UP_2748_TOKEN = 'made-up, later';
  await postbox.restart();
  assert.ok(!has().includes('MADE_UP_2748_TOKEN'), 'nor at a restart');
});

test('#2748 the environment the runner starts Postbox with is one the check passed', () => {
  const { given, home } = run();
  assert.deepEqual(checkedEnv(given), runEnv(given));
  writeFileSync(join(home, '.profile'), 'export AWS_SECRET_ACCESS_KEY=made-up\n');
  assert.throws(() => checkedEnv(given), /AWS_SECRET_ACCESS_KEY/);
  // The runner is a script that starts real agents, so what it does with the environment is read, not run.
  const runner = readFileSync(new URL('../../tools/uat-run.mjs', import.meta.url), 'utf8');
  assert.match(runner, /^ {2}const env = checkedEnv\(\{ gate, paths, scenario, dir, faults \}\);$/m);
  assert.match(runner, /await startPostbox\(\{[^}]*\n {4}env,\n/);
});
