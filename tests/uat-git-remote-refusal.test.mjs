// The runs a `- seed: git-remote` scenario refuses (#2748, tools/uat/git-remote.mjs): its guard is checked only in a
// Claude Code agent’s shell on this computer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitRemoteRefusal } from '../tools/uat/git-remote.mjs';
import { runEnv } from '../tools/uat/run-env.mjs';
import { runScenario } from '../tools/uat/run-scenario.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const run = (opt) => runScenario({ scenario: 'gitpush-auto', compat: true, ...opt }, ROOT);

test('#2748 a git-remote scenario runs with its agents on Claude Code', () => {
  assert.equal(run({}).scenario.seed, 'git-remote');
});

for (const backend of ['codex', 'antigravity-cli', 'kiro-cli'])
  test(`#2748 a git-remote scenario with an agent on ${backend} is refused, since the check doesn’t describe its shell`, () => {
    assert.throws(() => run({ backends: `developer=${backend}` }), new RegExp(`puts agents on ${backend}, and .* only in a Claude Code agent’s shell`));
  });

test('#2748 a git-remote scenario that moves an agent to another harness in a phase is refused', () => {
  const scenario = { seed: 'git-remote', backends: {}, phases: [{ triggers: ['ran-codex-auto-high'] }] };
  assert.match(gitRemoteRefusal(scenario) ?? '', /puts agents on codex/);
  assert.equal(gitRemoteRefusal({ ...scenario, seed: null }), null);
});

test('#2748 a git-remote run starts Postbox with no other harness’s CLI, and any other run with them all', () => {
  const paths = { streams: '/r', kiroStreams: '/r', agyStreams: '/r', codexStreams: '/r' };
  const env = (seed) => runEnv({ gate: { env: {} }, paths, scenario: { seed, skills: 'on' }, dir: '/r', faults: null, from: {} });
  for (const name of ['POSTBOX_CODEX_BIN', 'POSTBOX_KIRO_BIN', 'POSTBOX_AGY_BIN']) {
    assert.match(env('git-remote')[name], /^\/nonexistent\//, name);
    assert.equal(env(null)[name], undefined, name);
  }
});

test('#2748 a git-remote scenario with a --host is refused, saying why, and another scenario isn’t', () => {
  assert.throws(() => run({ host: ['uat-host'] }), /for this computer only: .* doesn’t reach an agent on a host/);
  const remote = runScenario({ scenario: 'remotehosts', host: ['uat-one', 'uat-two'] }, ROOT);
  assert.equal(remote.scenario.onHosts, true, 'its environment keeps the ssh agent for Postbox');
});
