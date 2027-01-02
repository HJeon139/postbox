// #2533: a resumed Claude Code agent gets Postbox’s current guide and tools. By default Claude Code records a
// conversation’s system prompt and tools on its first request and sends the record again on every resume until a
// compaction; `--system-prompt-snapshot off` renders them fresh each request, and a claude too old to know the flag
// refuses to start with it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { argsNow, sameProcess } from '../server/adapters/claude-admit.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { runArgs } from '../server/adapters/claude-code-args.mjs';
import { STREAM_INPUT_ARGS } from '../server/adapters/claude-stdin.mjs';
import { registerBackends } from '../server/backends.mjs';
import { welcomeWith } from './claude-code-remote-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const OFF = ['--system-prompt-snapshot', 'off'];
const snapshotOf = (/** @type {string[]} */ args) => {
  const at = args.indexOf(OFF[0]);
  return at < 0 ? null : args.slice(at, at + 2);
};

/** The arguments the adapter starts claude with for a turn, with claude at `version` on this computer. */
async function startedWith(version, state = {}) {
  /** @type {string[][]} */
  const spawned = [];
  const spawnImpl = /** @type {any} */ (
    (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
      spawned.push(args);
      throw new Error('stop here');
    }
  );
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: '/tmp/pb-fresh-prompt', spawnImpl, version });
  adapter.folderFor = async () => '/tmp/pb-fresh-prompt/agent';
  const ctx = {
    persona: { id: 'p1', handle: 'agent', backend: 'claude-code', model: 'claude-sonnet-5-5' },
    state: { ...state },
    saveState: () => {},
    handles: ['agent'],
    project: null,
    signal: new AbortController().signal,
  };
  await assert.rejects(adapter.deliver({}, { kind: 'user', text: 'Go on.' }, ctx), /stop here/);
  return spawned[0];
}

test('#2533 a resumed turn on a claude that knows the flag renders its guide and tools fresh', async () => {
  assert.deepEqual(snapshotOf(await startedWith('2.1.339', { claudeSessionId: 'earlier' })), OFF);
  assert.deepEqual(snapshotOf(await startedWith('2.1.296', { claudeSessionId: 'earlier' })), OFF, 'the oldest checked');
});

test('#2533 every turn has it, a new session’s too: a resume without it goes back to the first turn’s record', async () => {
  assert.deepEqual(snapshotOf(await startedWith('2.1.339')), OFF);
});

test('#2533 a claude older than the flag, or one whose version is unknown, starts without it', async () => {
  for (const version of ['2.1.295', 'unknown', null, undefined])
    assert.equal(snapshotOf(await startedWith(version, { claudeSessionId: 'earlier' })), null, String(version));
});

test('#2533 on a host, the flag follows the version the host’s daemon reported, not this computer’s', () => {
  const on = (/** @type {string | null} */ hostVersion, /** @type {string | null} */ here) =>
    runArgs('/tmp/pb-fresh-prompt', {
      ctx: {
        persona: { id: 'p1', handle: 'agent', backend: 'claude-code' },
        remote: { welcome: welcomeWith({ version: hostVersion }), settings: {}, version: '1.0.0' },
      },
      cwd: '/home/user/postbox-work/agent',
      id: 's1',
      resume: true,
      guide: 'Guide.',
      addDirs: [],
      fork: null,
      remote: { server: { postbox: { type: 'stdio', command: 'node', args: [] } } },
      version: here,
    });
  assert.deepEqual(snapshotOf(on('2.1.339', null)), OFF);
  assert.equal(snapshotOf(on('2.1.200', '2.1.339')), null);
  assert.equal(snapshotOf(on(null, '2.1.339')), null, 'a host whose claude’s version is unknown');
});

test('#2533 a live process that took the flag still admits a later message: a turn started now would take it too', () => {
  const ctx = {
    persona: { id: 'p1', handle: 'agent', backend: 'claude-code', model: 'claude-sonnet-5-5' },
    state: { claudeSessionId: 's1' },
    handles: ['agent'],
    project: null,
  };
  const at = { workRoot: '/tmp/pb-fresh-prompt', cwd: '/tmp/pb-fresh-prompt/agent' };
  const message = { kind: 'user', text: '' };
  const { guide } = argsNow({ ...at, args: [], session: {}, message, ctx });
  for (const version of ['2.1.339', null]) {
    // What run() started the process with, for the same turn.
    const args = [
      ...runArgs(at.workRoot, { ctx, cwd: at.cwd, id: 's1', resume: true, guide, addDirs: [], fork: null, remote: null, version }),
      ...STREAM_INPUT_ARGS,
    ];
    assert.deepEqual(snapshotOf(args), version ? OFF : null, String(version));
    const now = argsNow({ ...at, args, session: {}, message, ctx });
    assert.equal(sameProcess(now.args, args), true, String(version));
  }
});

test('#2533 Postbox gives Claude Code’s adapter the version it found as it started', async () => {
  const adapters = new AdapterRegistry();
  const none = async () => null;
  await registerBackends(adapters, {
    dataDir: tempDir('pb-fresh-prompt-'),
    demo: false,
    probes: { claude: async () => '2.1.339', kiro: none, agy: none, codex: none },
  });
  assert.equal(adapters.get('claude-code').version, '2.1.339');
});
