// The advisor’s ask (server/child-advisor.mjs) through the Model field’s try (server/model-try.mjs): the same one turn
// with no tools, its own prompt and effort, and the model’s whole answer back. Nothing of how it ended is kept, since a
// model that fails here may still run for an agent. No model runs here: the CLI’s stream is recorded.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { notIsolated } from '../server/adapters/codex-try.mjs';
import { answersOf, fakeAppServer } from './codex-fixture.mjs';
import { codexOnHost } from './codex-remote-fixture.mjs';
import { createFakeDaemon } from './fake-daemon.mjs';
import { after, cli, recorded, trying } from './model-try-fixture.mjs';
import { fakeHosts } from './remote-turns-helpers.mjs';

test('an ask sends its prompt at its effort, with no tools, and answers what the model said, keeping nothing', async () => {
  const { spawn, runs: started } = cli(recorded('claude-code/block'));
  const { tries, runs } = await trying('claude-code', spawn);
  const said = await tries.ask('claude-code', null, 'claude-fable-5-2', { prompt: 'Queue or cron?', effort: 'high' }, new AbortController().signal);
  assert.ok(said.text?.trim(), `an answer: ${JSON.stringify(said)}`);
  const [{ args, stdin }] = started;
  assert.equal(stdin, 'Queue or cron?');
  assert.equal(after(args, '--effort'), 'high');
  assert.ok(args.includes('--tools='));
  assert.deepEqual(runs.of('claude-code'), {}, 'nothing kept');
});

test('an ask that fails answers why', async () => {
  const { spawn } = cli(recorded('claude-code/resume-missing'), { code: 1 });
  const { tries } = await trying('claude-code', spawn);
  const said = await tries.ask('claude-code', null, 'm-1', { prompt: 'Q' }, new AbortController().signal);
  assert.equal(said.text, undefined);
  assert.match(String(said.why), /Claude Code hit an error/);
});

test('a Codex ask has no shell, browser, apps, pictures, agents or goals, in an empty folder outside the data folder, removed after', async () => {
  // Its prompt is an agent’s, which may carry injected text, and Codex’s read-only sandbox lets a shell read the whole
  // disk: the data folder’s other rooms, or a hosted one’s (the Integrator’s review of #2459).
  /** @type {any[]} */
  const seen = [];
  /** @type {{ args: string[], cwd: string }[]} */
  const spawned = [];
  const spawn = (/** @type {string} */ _bin, /** @type {string[]} */ args, /** @type {any} */ options) => {
    spawned.push({ args, cwd: options.cwd });
    return fakeAppServer(seen);
  };
  const { tries, dataDir } = await trying('codex', spawn);
  await tries.ask('codex', null, 'gpt-9.1-astra', { prompt: 'Q', effort: 'high' }, new AbortController().signal);
  const [{ args, cwd }] = spawned;
  for (const off of ['shell_tool', 'unified_exec', 'browser_use', 'apps', 'view_image', 'multi_agent', 'goals'])
    assert.ok(args.includes(`features.${off}=false`), off);
  assert.ok(!resolve(cwd).startsWith(resolve(dataDir)), `${cwd} is outside ${dataDir}`);
  assert.equal(existsSync(cwd), false, 'and gone after');
  spawned.length = 0;
  await tries.try('codex', null, 'gpt-9.1-astra');
  // Only the memories feature, which every Codex launch turns off (#2557), not the ask’s tools.
  const features = spawned[0].args.filter((a) => a.startsWith('features.'));
  assert.deepEqual(features, ['features.memories=false'], 'a plain try is as it was');
});

test('a Codex ask starts its thread apart from the person’s own Codex MCP servers and tools; a plain try is as it was', async () => {
  // Their servers’ tools would be open to an agent’s prompt, which may carry injected text (#2506). An isolated thread
  // keeps them all off without Postbox reading their config, whose answer carries those servers’ secrets.
  /** @type {any[]} */
  const seen = [];
  /** @type {string[][]} */
  const spawned = [];
  const spawn = (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    spawned.push(args);
    return fakeAppServer(seen);
  };
  const { tries } = await trying('codex', spawn);
  const said = await tries.ask('codex', null, 'gpt-9.1-astra', { prompt: 'Q', effort: 'high' }, new AbortController().signal);
  assert.equal(said.text, 'reply', JSON.stringify(said));
  const sent = (/** @type {string} */ method) => seen.find((m) => m.method === method)?.params;
  assert.equal(sent('initialize').capabilities?.experimentalApi, true, 'which Codex needs to take the isolated thread');
  assert.equal(sent('thread/start').isolatedDynamicTools, true, JSON.stringify(sent('thread/start')));
  assert.deepEqual(sent('thread/start').environments, []);
  assert.ok(sent('thread/start').baseInstructions, 'which Codex needs for an isolated thread');
  assert.equal(sent('turn/start').cwd, undefined, 'a cwd asks for the local environment back');
  assert.ok(!seen.some((m) => m.method === 'config/read'), 'their config isn’t read');
  assert.ok(spawned[0].includes('features.plugins=false'));

  seen.length = 0;
  await tries.try('codex', null, 'gpt-9.1-astra');
  assert.equal(sent('initialize').capabilities, undefined, 'a plain try is as it was');
  assert.equal(sent('thread/start').isolatedDynamicTools, undefined);
  assert.ok(sent('turn/start').cwd);
});

test('a Codex ask that Codex refuses to isolate fails before its turn, with Codex’s reason', async () => {
  // What Codex 0.179 answers an isolated thread/start without experimentalApi, recorded.
  const refusal = { code: -32600, message: 'thread/start.isolatedDynamicTools requires experimentalApi capability' };
  /** @type {any[]} */
  const seen = [];
  const { tries } = await trying('codex', () => fakeAppServer(seen, { threadError: () => refusal }));
  const said = await tries.ask('codex', null, 'gpt-9.1-astra', { prompt: 'Q' }, new AbortController().signal);
  assert.equal(said.text, undefined);
  assert.match(String(said.why), /requires experimentalApi capability/);
  assert.ok(!seen.some((m) => m.method === 'turn/start'), 'the prompt never went to the model');
});

test('a Codex ask whose thread Codex doesn’t say is isolated fails before its turn, with its servers maybe on', async () => {
  // A Codex that doesn’t know isolatedDynamicTools ignores it and starts the thread with every server on (#2506).
  /** @type {any[]} */
  const seen = [];
  const { tries } = await trying('codex', () => fakeAppServer(seen, { isolates: false }));
  const said = await tries.ask('codex', null, 'gpt-9.1-astra', { prompt: 'Q' }, new AbortController().signal);
  assert.equal(said.text, undefined, JSON.stringify(said));
  assert.match(String(said.why), /didn’t start the ask’s thread apart from your Codex MCP servers/);
  assert.ok(!seen.some((m) => m.method === 'turn/start'), 'the prompt never went to the model');
});

test('on a host, a Codex ask puts none of the person’s MCP secrets in the host’s out.jsonl or Postbox', async () => {
  // A host writes the app-server’s stdout to the turn’s out.jsonl before Postbox reads it (server/remote/host/
  // runner-turn.mjs). Codex 0.179’s config/read answer carries an MCP server’s env values, headers and URL, and a server
  // that starts reports its URL in its startup status: recorded with fake secrets (fixtures/codex-app-server/README.md).
  const plain = answersOf('ask-config-read.jsonl');
  const isolated = answersOf('ask-isolated.jsonl');
  const reId = (/** @type {any[]} */ lines, /** @type {number} */ id) => lines.map((l) => JSON.stringify(l.id === undefined ? l : { ...l, id }));
  const played = (/** @type {any} */ req) => {
    if (req.method === 'config/read') return reId(plain.get(4) ?? [], req.id);
    if (req.method === 'thread/start') return reId((req.params?.isolatedDynamicTools ? isolated : plain).get(2) ?? [], req.id);
    return null;
  };
  const d = createFakeDaemon({ autoEnd: false, lines: [] });
  const host = codexOnHost(d, { played });
  try {
    const { tries, runs } = await trying('codex', () => assert.fail('an ask on a host starts nothing here'), { hosts: fakeHosts(d) });
    const said = await tries.ask('codex', 'ho_1', 'gpt-9.1-astra', { prompt: 'Q', effort: 'high' }, new AbortController().signal);
    assert.ok(said.text?.trim(), `an answer: ${JSON.stringify(said)}`);
    const turns = [...d.turns.values()].filter((t) => t.harness === 'codex');
    assert.equal(turns.length, 1);
    const out = turns[0].out.map((/** @type {any} */ l) => l.text).join('\n');
    assert.doesNotMatch(out, /SECRET_/, 'no secret in out.jsonl');
    assert.match(out, /"isolatedDynamicTools":true/, 'the isolated thread’s answer is there');
    assert.doesNotMatch(JSON.stringify({ said, runs: runs.of('codex'), received: d.received }), /SECRET_/, 'nor in Postbox');
  } finally {
    host.stop();
  }
});

test('a Codex ask’s thread answer that keeps an environment or names no thread id is refused', () => {
  const thread = { id: 'thr-1', environments: [] };
  assert.equal(notIsolated({ isolatedDynamicTools: true, thread }), null, 'as Codex 0.179 answers');
  const local = [{ environmentId: 'local', cwd: '/work', runtimeWorkspaceRoots: ['/work'] }];
  assert.ok(notIsolated({ isolatedDynamicTools: true, thread: { ...thread, environments: local } }), 'an environment is the folder back');
  assert.ok(notIsolated({ isolatedDynamicTools: true, thread: { ...thread, id: 1 } }), 'a thread id that isn’t a string');
  assert.ok(notIsolated({ isolatedDynamicTools: true, thread: { environments: [] } }), 'no thread id');
});

test('a Codex ask’s thread answer with no environment and a thread id is refused when it doesn’t say the thread is isolated', () => {
  // A Codex that ignores isolatedDynamicTools may still answer with no environment, since the ask names no cwd.
  const thread = { id: 'thr-1', environments: [] };
  assert.ok(notIsolated({ thread }), 'isolatedDynamicTools missing');
  assert.ok(notIsolated({ isolatedDynamicTools: false, thread }), 'isolatedDynamicTools false');
  assert.ok(notIsolated({ isolatedDynamicTools: 'true', thread }), 'isolatedDynamicTools not the boolean true');
});

test('a Codex too old to isolate an ask’s thread is never asked to start one, and the ask says to update Codex', async () => {
  // Codex’s initialize answers only its version (codex-try.mjs, ISOLATES_FROM); one before 0.179.0 would ignore
  // isolatedDynamicTools and start every server of the person’s config at thread/start (#2506).
  /** @type {any[]} */
  const seen = [];
  const { tries } = await trying('codex', () => fakeAppServer(seen, { version: '0.178.0', isolates: false }));
  const said = await tries.ask('codex', null, 'gpt-9.1-astra', { prompt: 'Q' }, new AbortController().signal);
  assert.equal(said.text, undefined, JSON.stringify(said));
  assert.match(String(said.why), /Codex 0\.178\.0 can’t start the ask’s thread apart .* Update the Codex CLI to 0\.179\.0 or later/);
  assert.deepEqual(
    seen.map((m) => m.method),
    ['initialize'],
    'no thread, so no server started',
  );

  seen.length = 0;
  await tries.try('codex', null, 'gpt-9.1-astra');
  assert.ok(
    seen.some((m) => m.method === 'turn/start'),
    'a plain try on that Codex is as it was',
  );
});

for (const version of ['0.178.0', '0.179.0-alpha.1'])
  test(`on a host, Codex ${version}, too old to isolate an ask’s thread, starts none of the person’s MCP servers into out.jsonl`, async () => {
    // The Codex here ignores isolatedDynamicTools: its thread/start plays the recorded ordinary startup, whose server status
    // carries the fake secret URL, and a host writes it to out.jsonl before Postbox could check the answer (#2506).
    const plain = answersOf('ask-config-read.jsonl');
    const reId = (/** @type {any[]} */ lines, /** @type {number} */ id) => lines.map((l) => JSON.stringify(l.id === undefined ? l : { ...l, id }));
    const played = (/** @type {any} */ req) => (req.method === 'thread/start' ? reId(plain.get(2) ?? [], req.id) : null);
    const d = createFakeDaemon({ autoEnd: false, lines: [] });
    const host = codexOnHost(d, { played, version });
    try {
      const { tries, runs } = await trying('codex', () => assert.fail('an ask on a host starts nothing here'), { hosts: fakeHosts(d) });
      const said = await tries.ask('codex', 'ho_1', 'gpt-9.1-astra', { prompt: 'Q', effort: 'high' }, new AbortController().signal);
      const turns = [...d.turns.values()].filter((t) => t.harness === 'codex');
      assert.equal(turns.length, 1);
      const methods = turns[0].writes.map((/** @type {string} */ w) => JSON.parse(w).method);
      assert.ok(!methods.includes('thread/start'), `no thread/start: ${methods}`);
      const out = turns[0].out.map((/** @type {any} */ l) => l.text).join('\n');
      assert.doesNotMatch(out, /SECRET_|mcpServer\/startupStatus/, 'no server’s startup in out.jsonl');
      assert.doesNotMatch(JSON.stringify({ said, runs: runs.of('codex'), received: d.received }), /SECRET_/, 'nor in Postbox');
      assert.match(String(said.why), /Update the Codex CLI to 0\.179\.0 or later/, JSON.stringify(said));
    } finally {
      host.stop();
    }
  });

test('on a host, an ask runs in a new folder of its own, named for its turn, not the try’s shared one', async () => {
  // As here: an agent’s prompt has nothing of the host’s other folders beside it, and the host removes the folder as
  // the turn ends (server/remote/host/cleanup-advisor.mjs). The owner’s ruling on #2459: “Fix host folder”.
  const d = createFakeDaemon({ lines: recorded('claude-code/block') });
  const { tries } = await trying('claude-code', () => assert.fail('an ask on a host starts nothing here'), { hosts: fakeHosts(d) });
  const said = await tries.ask('claude-code', 'ho_1', 'claude-fable-5-2', { prompt: 'Q', effort: 'high' }, new AbortController().signal);
  assert.ok(said.text?.trim(), `an answer: ${JSON.stringify(said)}`);
  const start = d.received.find((/** @type {any} */ m) => m.type === 'start');
  assert.equal(start.folder, `/home/user/postbox-work/.advisor.${start.turn}`);
});
