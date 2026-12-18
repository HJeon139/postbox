// The advisor’s ask (server/child-advisor.mjs) through the Model field’s try (server/model-try.mjs): the same one turn
// with no tools, its own prompt and effort, and the model’s whole answer back. Nothing of how it ended is kept, since a
// model that fails here may still run for an agent. No model runs here: the CLI’s stream is recorded.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fakeAppServer } from './codex-fixture.mjs';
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

test('a Codex ask has no shell, browser, apps or pictures, in an empty folder outside the data folder, removed after', async () => {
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
  for (const off of ['shell_tool', 'unified_exec', 'browser_use', 'apps', 'view_image']) assert.ok(args.includes(`features.${off}=false`), off);
  assert.ok(!resolve(cwd).startsWith(resolve(dataDir)), `${cwd} is outside ${dataDir}`);
  assert.equal(existsSync(cwd), false, 'and gone after');
  spawned.length = 0;
  await tries.try('codex', null, 'gpt-9.1-astra');
  assert.ok(!spawned[0].args.some((a) => a.startsWith('features.')), 'a plain try is as it was');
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
