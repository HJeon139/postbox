// #479: Codex keeps its memories in the Codex home, beside the person’s sign-in, so every persona on Codex would read
// and write the person’s memories, and each other’s. Each turn’s app-server, on this computer and on a host, turns them
// off. Checked with codex-cli 0.167.0: config/read on `codex app-server -c memories.use_memories=false -c
// memories.generate_memories=false` reports both false, from the sessionFlags layer; with neither, memories is unset.
// #2557: with only those two, a turn in a home with memories on still started Codex’s memory pipeline, which can
// summarize the person’s other threads; `-c features.memories=false` turns the feature off, so every launch carries it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodexAdapter, codexConfigArgs } from '../server/adapters/codex.mjs';
import { codexRemoteConfigArgs } from '../server/adapters/codex-remote.mjs';
import { CODEX_ROOT, fakeAppServer } from './codex-fixture.mjs';
import { trying } from './model-try-fixture.mjs';

const OFF = ['-c', 'memories.use_memories=false', '-c', 'memories.generate_memories=false', '-c', 'features.memories=false'];

/** Whether `args` holds `want` in order, side by side. */
const holds = (/** @type {string[]} */ args, /** @type {string[]} */ want) => args.some((_, i) => want.every((w, j) => args[i + j] === w));

test('#479: a Codex turn on this computer neither reads nor writes Codex memories, nor starts their pipeline', () => {
  assert.ok(holds(codexConfigArgs('http://127.0.0.1:4173/mcp?session=s1'), OFF));
});

test('#479: a Codex turn on a host neither reads nor writes Codex memories, nor starts their pipeline', () => {
  assert.ok(holds(codexRemoteConfigArgs('/usr/bin/node', ['/home/user/shim.mjs', 'turn-1'], 60_000), OFF));
});

// The launches themselves, not only the helpers above: a child’s turn is a turn of this same adapter, and a turn on a
// host is checked by its whole argv in tests/codex-remote.test.mjs.
test('#479: the app-server a Codex turn on this computer starts is launched with all three memories switches', async () => {
  /** @type {string[][]} */
  const spawned = [];
  const adapter = new CodexAdapter({
    workRoot: CODEX_ROOT,
    spawnImpl: (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
      spawned.push(args);
      return fakeAppServer([]);
    },
  });
  const ctx = {
    persona: { handle: 'critic', model: 'gpt-5.6-terra', effort: 'medium', permissionMode: 'acceptEdits' },
    project: { folder: `${CODEX_ROOT}/project` },
    handles: ['critic'],
    state: {},
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=s1',
    text: () => {},
    activity: () => {},
    status: () => {},
    saveState: () => {},
    checkpoint: () => {},
    pathOf: () => null,
  };
  await adapter.deliver({}, { kind: 'user', text: 'Say hello.' }, ctx);
  assert.equal(spawned.length, 1);
  assert.ok(holds(spawned[0], OFF), spawned[0].join(' '));
});

test('#479: the app-server a Codex model try and an advisor’s ask start is launched with all three memories switches', async () => {
  /** @type {string[][]} */
  const spawned = [];
  const spawn = (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    spawned.push(args);
    return fakeAppServer([]);
  };
  const { tries } = await trying('codex', spawn);
  await tries.try('codex', null, 'gpt-9.1-astra');
  await tries.ask('codex', null, 'gpt-9.1-astra', { prompt: 'Q' }, new AbortController().signal);
  assert.equal(spawned.length, 2);
  for (const args of spawned) assert.ok(holds(args, OFF), args.join(' '));
});
