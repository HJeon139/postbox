// #1975, slice 2, part 1 (designs/508/1975-live-process.md, “Who may call a tool”): a Claude Code process on this
// computer gets a record of its own, its execution, which holds its MCP token. mcp.mjs asks one function, callerOf,
// whose call it is: the running turn’s, the live process’s between turns (reads only), or no one’s. A process Postbox
// has decided to end is no one’s from that moment, before it exits (#126).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { callerOf } from '../server/mcp-caller.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup, sleep } from './side-threads-fixture.mjs';

const call = (
  /** @type {any} */ rt,
  /** @type {string} */ sessionId,
  /** @type {string} */ name,
  /** @type {any} */ args,
  /** @type {string | null} */ token,
) => handleMcp(rt, sessionId, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token);

/** A room whose agent runs on a backend with a live process, and a turn whose process never exits on its own. */
async function liveTurn() {
  const ctx = setup();
  ctx.adapter.capabilities = { liveProcess: true };
  let exit = () => {};
  const exited = new Promise((r) => {
    exit = () => r(undefined);
  });
  // The process ignores the abort, as a CLI killed with SIGKILL takes a moment to: it exits only when the test says.
  ctx.adapter.next.push(async () => exited);
  ctx.rt.sendMessage(ctx.t.id, { text: '@alpha wait' });
  await sleep(5);
  const token = /** @type {string} */ (arrange.turnToken(ctx.rt, ctx.alpha.id));
  return { ...ctx, token, exit };
}

test('#1975 a turn on a backend with a live process holds its execution’s token, and the call runs as the turn’s', async () => {
  const { rt, alpha, t, token, exit } = await liveTurn();
  assert.equal(rt.running.executionOf(alpha.id)?.token, token, 'one token, the process’s');
  assert.ok(callerOf(rt, alpha.id, token)?.turn, 'the running turn’s call');
  assert.equal((await call(rt, alpha.id, 'define_term', { term: 'W', definition: 'D' }, token)).result.isError, false);
  assert.equal(Object.keys(rt.s.glossary[t.id] ?? {}).length, 1, 'the term is defined');
  exit();
  await settle(rt);
  assert.equal(rt.running.executionOf(alpha.id), undefined, 'the record goes when the process exits');
});

test('#1975 Stop refuses the process’s token at once, while the process hasn’t exited yet (#126)', async () => {
  const { rt, alpha, t, token, exit } = await liveTurn();
  arrange.stopTurn(rt, alpha.id);
  assert.ok(rt.running.executionOf(alpha.id)?.retiring, 'still there, retiring, until it exits');
  assert.equal(callerOf(rt, alpha.id, token), null);
  assert.equal((await call(rt, alpha.id, 'define_term', { term: 'W', definition: 'D' }, token)).error?.code, -32001, 'a write');
  assert.equal((await call(rt, alpha.id, 'read_conversation', {}, token)).error?.code, -32001, 'and a read');
  assert.deepEqual(rt.s.glossary[t.id] ?? {}, {});
  exit();
  await settle(rt);
});

test('#1975 a store outage, which ends the turn without Stop, refuses the token at once too', async () => {
  const { rt, store, alpha, token, exit } = await liveTurn();
  store.fail(Object.assign(new Error('disk sync refused'), { code: 'EIO' }));
  assert.equal(callerOf(rt, alpha.id, token), null);
  exit();
  await settle(rt);
});

test('#1975 between turns, a live process’s token reads, and is refused a write and a permission prompt', async () => {
  const { rt, alpha, t } = setup();
  const token = rt.running.openExecution(alpha.id).token; // a process left idle after its turn’s result (part 2)
  assert.ok(callerOf(rt, alpha.id, token)?.between);
  const read = await call(rt, alpha.id, 'read_conversation', {}, token);
  assert.equal(read.result?.isError, false, 'a read runs');
  const write = await call(rt, alpha.id, 'define_term', { term: 'W', definition: 'D' }, token);
  assert.equal(write.result?.isError, true);
  assert.match(write.result.content[0].text, /Postbox shows this in your next turn; the job’s end wakes you/);
  assert.deepEqual(rt.s.glossary[t.id] ?? {}, {}, 'nothing written');
  const asked = await call(rt, alpha.id, 'permission_prompt', { tool_name: 'Bash', input: { command: 'ls' } }, token);
  assert.match(JSON.stringify(asked), /No turn is open, so Postbox didn’t ask the person and the call didn’t run/);
  rt.running.retire(alpha.id);
  assert.equal(callerOf(rt, alpha.id, token), null, 'retiring: no one’s');
});

test('#1975 each process gets a token of its own, and a backend without a live process keeps one per turn', async () => {
  const live = await liveTurn();
  const first = live.token;
  live.exit();
  await settle(live.rt);
  live.adapter.next.push(async () => {});
  live.rt.sendMessage(live.t.id, { text: '@alpha again' });
  await sleep(5);
  const second = live.rt.running.executionOf(live.alpha.id)?.token ?? live.rt.running.turnOf(live.alpha.id)?.token;
  assert.notEqual(second, first);
  await settle(live.rt);
  const { rt, adapter, t, alpha } = setup(); // the scripted backend: no live process
  adapter.next.push(async () => sleep(20));
  rt.sendMessage(t.id, { text: '@alpha wait' });
  await sleep(5);
  assert.ok(arrange.turnToken(rt, alpha.id), 'a token of the turn’s own');
  assert.equal(rt.running.executionOf(alpha.id), undefined, 'and no execution');
  await settle(rt);
});

test('#1975 a message held behind a turn starts its own turn the moment that turn ends, with a process of its own', async () => {
  const { rt, adapter, alpha, exit } = await liveTurn();
  adapter.next.push(async (/** @type {any} */ c) => c.text('second'));
  rt.turnService.run(alpha.id, { kind: 'user', text: 'And then this.' }); // queued on the running turn (waitsBehind), started at its end (takePending)
  await sleep(5);
  exit();
  await settle(rt);
  assert.equal(adapter.calls.length, 2, 'the held message got its turn');
  assert.equal(rt.running.busy(alpha.id), false, 'and the session isn’t left busy');
  assert.equal(rt.running.executionOf(alpha.id), undefined, 'each process’s record went at its exit');
});

test('#1975 a token is the session’s alone: session B’s is refused on session A, while B’s turn runs and between its turns', async () => {
  const { rt, alpha, beta, token, exit } = await liveTurn();
  const other = rt.running.openExecution(beta.id).token; // B’s process, idle between turns
  assert.equal(callerOf(rt, alpha.id, other), null, 'B’s idle process’s token on A, whose turn runs');
  assert.equal(callerOf(rt, beta.id, token), null, 'A’s running turn’s token on B, whose process is idle');
  exit();
  await settle(rt);
  const idle = rt.running.openExecution(alpha.id).token; // A idle between turns too
  assert.equal(callerOf(rt, alpha.id, other), null, 'B’s token on A, both idle');
  assert.ok(callerOf(rt, alpha.id, idle)?.between);
});
