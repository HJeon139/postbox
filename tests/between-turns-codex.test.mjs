// #2146 (designs/architecture/background-processes.md, “Writes between turns” and “Codex”): a background period opens
// only for Claude Code on this computer. A Codex app-server that runs on past its turn with a command holds a valid
// token, and between turns its reads run while its writes stay refused, in the first turn’s thread and in a later one’s.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEEDS_TURN } from '../server/background-period.mjs';
import { call } from './between-turns-room.mjs';
import { JOB_END, leftRunning, SECOND } from './codex-live-room.mjs';
import { until } from './live-process-room.mjs';

const card = { id: 'bk_cx', type: 'card', version: 1, fallback: 'From Codex', body: 'From Codex.' };

/** Each write between turns is refused with the message, and nothing lands. @param {any} r */
async function refusedWrites(r) {
  const execution = r.rt.running.executionOf(r.se.id);
  for (const [name, args] of /** @type {[string, any][]} */ ([
    ['define_term', { term: 'Sweep', definition: 'The job.' }],
    ['show_block', { block: card }],
  ])) {
    const answer = await call(r.rt, r.se.id, name, args, execution.token);
    assert.equal(answer.result?.isError, true, `${name} is refused`);
    assert.equal(answer.result.content[0].text, NEEDS_TURN, `${name} is refused with the message`);
  }
  assert.deepEqual(r.store.state.glossary[r.t.id] ?? {}, {}, 'no term was written');
  assert.equal(
    r.store.state.items[r.t.id].some((/** @type {any} */ i) => i.block?.id === 'bk_cx'),
    false,
    'no block landed',
  );
  assert.equal(execution.period ?? null, null, 'no background period opened');
}

test('#2146 a Codex app-server between turns has no background period: its writes stay refused', async () => {
  const r = await leftRunning();
  await refusedWrites(r);
  r.servers[0].say(JOB_END);
  await until(() => !r.rt.turns.has(r.se.id) && !r.rt.running.executionOf(r.se.id), 'the job ended, with no process left');
});

test('#2146 a later turn in a Codex app-server opens no background period either', async () => {
  const r = await leftRunning();
  r.rt.sendMessage(r.t.id, { text: '@gpt a question' });
  await until(() => r.starts(r.servers[0]).length === 2, 'the second turn runs in the app-server');
  r.servers[0].say(SECOND.slice(1));
  await until(() => !r.rt.turns.has(r.se.id), 'the second turn ended, its command running on');
  assert.ok(r.rt.running.executionOf(r.se.id), 'the app-server runs on');
  await refusedWrites(r);
  r.servers[0].say(JOB_END);
  await until(() => !r.rt.turns.has(r.se.id) && !r.rt.running.executionOf(r.se.id), 'the job ended, with no process left');
});
