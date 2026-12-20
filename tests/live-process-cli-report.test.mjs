// The turn Claude Code opens itself when a background job ends (live-process.mjs’s cliTurn) is there to report what came
// of the job, as a turn woken by a child’s result is (#2517, ending-reaction.mjs): an ending reaction in it doesn’t drop
// the report written after it. The stand-in CLI plays background-done (2.1.296), held at that turn’s init (line 36):
// what it writes next (line 60) is its report on the job.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { room, until } from './live-process-room.mjs';

test('#2517 a turn Claude Code opens when its job ends that reacts to end it still posts its report on the job', { timeout: 15_000 }, async () => {
  /** @type {() => void} */
  let resume = () => {};
  const held = new Promise((go) => {
    resume = () => go(undefined);
  });
  const r = room(['background-done', 'block'], { pauseAfter: 36, resume: held });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0]?.paused && r.rt.turns.has(r.se.id), 'the CLI started a turn of its own');
  const asked = r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'user');
  const turn = r.rt.turns.get(r.se.id);
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'react', arguments: { id: asked.id, emoji: '✅', end: true } } };
  const answer = /** @type {any} */ (await handleMcp(r.rt, r.se.id, call, turn.token)).result.content[0].text;
  assert.match(answer, /what you write next is posted/);
  resume();
  await until(() => !r.rt.turns.has(r.se.id), 'its turn ended');
  const said = r.store
    .items(r.t.id)
    .filter((/** @type {any} */ i) => i.kind === 'agent' && i.text?.trim())
    .map((/** @type {any} */ i) => i.text);
  assert.ok(
    said.some((x) => /The background command finished with exit code 0/.test(x)),
    said.join(' | '),
  );
});
