// The advisor’s ask (server/child-advisor.mjs) through the Model field’s try (server/model-try.mjs): the same one turn
// with no tools, its own prompt and effort, and the model’s whole answer back. Nothing of how it ended is kept, since a
// model that fails here may still run for an agent. No model runs here: the CLI’s stream is recorded.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { after, cli, recorded, trying } from './model-try-fixture.mjs';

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
