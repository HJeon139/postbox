// #2780, from the review of server/mcp-call-by.mjs: a call names its tool_use id in `_meta`, which the agent sends, so
// an id is trusted only for the call it names: the same Postbox tool, still open, and named once. A crafted or reused
// id (a subagent’s Read, a parent’s Bash, a call already answered or already named) says nothing of who made the call,
// which is then judged as one that named none (ending-reaction.mjs, noteSubagentEnd).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { callBy } from '../server/mcp-call-by.mjs';
import { CALLER_ID_MAX, CALLER_WAITS_MAX } from '../shared/limits.mjs';
import * as arrange from './arrange.mjs';
import { ANSWER, ENDS, HELD, personAsks, QUESTION, said } from './ending-reaction-asked-fixture.mjs';

const REACT = 'mcp__postbox__react';

/** The stream’s report of a subagent’s call, as Claude Code’s reads: under the Agent call `toolu_agent`. */
const subagents = (id, name, input) => ({ id, name, input, who: 'helper', parent: 'toolu_agent' });

/** A tools/call message, as Claude Code sends one, with `useId` in `_meta`. */
const message = (name, args, useId, id = 1) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name, arguments: args, _meta: { 'claudecode/toolUseId': useId } },
});

/** A call through Postbox’s MCP server, as Claude Code makes one, with `useId` in `_meta`: the text the agent reads. */
async function mcp(c, name, args, useId) {
  const u = new URL(c.mcpUrl).searchParams;
  return (await handleMcp(c.rt, u.get('session'), message(name, args, useId), u.get('turn'))).result.content[0].text;
}

/** How many waits for a call’s line the turn holds now: each one’s watcher (turn-work.mjs, watch). */
const waiting = (turn) => [...(turn.callWatchers?.values() ?? [])].reduce((n, set) => n + set.size, 0);
/** A react call’s params that name `id`. */
const naming = (id) => ({ name: 'react', _meta: { 'claudecode/toolUseId': id } });
/** The reactions on the person’s message. */
const reactionsOn = (f, id) => f.store.items(f.t.id).find((i) => i.id === id)?.reactions ?? [];

test('#2780 MCP: a parent’s ending reaction that names a subagent’s Read isn’t taken for the subagent’s', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.toolUse(subagents('toolu_s1', 'Read', { file_path: 'notes.md' }));
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_s1'));
    c.text(ANSWER);
  });
  assert.match(told[0], HELD, 'the parent hasn’t answered the person, so its reaction holds the turn');
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780 MCP: a subagent’s ending reaction that names its parent’s Bash isn’t taken for the parent’s', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.toolUse({ id: 'toolu_bash', name: 'Bash', input: { command: 'ls' } });
    c.text(ANSWER);
    c.toolUse(subagents('toolu_s1', REACT, { id, emoji: '👍', end: true }));
    told.push(await mcp(c, 'react', { id, emoji: '👍', end: true }, 'toolu_bash'));
    c.text(' More of the parent’s report.');
  });
  assert.match(told[0], ENDS);
  assert.deepEqual(said(f, 'alpha'), [`${ANSWER} More of the parent’s report.`], 'the parent’s words after it are posted');
});

test('#2780 MCP: a parent’s ending reaction that names a subagent’s answered reaction isn’t taken for the subagent’s', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.toolUse(subagents('toolu_s1', REACT, { id, emoji: '👀' }));
    c.toolResult({ id: 'toolu_s1', isError: false, text: 'Reacted.' });
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_s1'));
    c.text(ANSWER);
  });
  assert.match(told[0], HELD);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780 MCP: a parent’s ending reaction that names a subagent’s reaction already named isn’t taken for the subagent’s', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.toolUse(subagents('toolu_s1', REACT, { id, emoji: '👀' }));
    told.push(await mcp(c, 'react', { id, emoji: '👀' }, 'toolu_s1'));
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_s1'));
    c.text(ANSWER);
  });
  assert.match(told[1], HELD, 'one id names one call');
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780: an id longer than CALLER_ID_MAX names nothing, and nothing waits for it', async () => {
  const turn = {};
  const by = callBy(turn, 'react', naming(`toolu_${'x'.repeat(CALLER_ID_MAX)}`));
  assert.equal(waiting(turn), 0);
  assert.equal(await by, null);
});

test('#2780: a turn waits for at most CALLER_WAITS_MAX calls’ lines at once; one more names nothing at once', async () => {
  const turn = {};
  const gone = new AbortController();
  const waits = Array.from({ length: CALLER_WAITS_MAX + 3 }, (_, i) => callBy(turn, 'react', naming(`toolu_${i}`), gone.signal));
  assert.equal(waiting(turn), CALLER_WAITS_MAX);
  assert.deepEqual(await Promise.all(waits.slice(CALLER_WAITS_MAX)), [null, null, null], 'the ones past it, before any wait ends');
  gone.abort();
  assert.deepEqual(await Promise.all(waits), Array(CALLER_WAITS_MAX + 3).fill(null));
  assert.equal(waiting(turn), 0);
});

test('#2780: Stop ends a call’s wait for its line at once', async () => {
  const turn = { abort: new AbortController() };
  const by = callBy(turn, 'react', naming('toolu_never'));
  assert.equal(waiting(turn), 1);
  turn.abort.abort();
  assert.equal(waiting(turn), 0);
  assert.equal(await by, null);
});

test('#2780 MCP: a batch of many calls whose lines never come waits on at most CALLER_WAITS_MAX of them', async () => {
  let most = 0;
  await personAsks(QUESTION, async (c, id) => {
    const u = new URL(c.mcpUrl).searchParams;
    const turn = arrange.liveTurn(c.rt, u.get('session'));
    const gone = new AbortController();
    const batch = Array.from({ length: CALLER_WAITS_MAX * 4 }, (_, i) => message('react', { id, emoji: '👀' }, `toolu_${i}`, i + 1));
    const answered = handleMcp(c.rt, u.get('session'), batch, u.get('turn'), gone.signal);
    await new Promise((r) => setImmediate(r));
    most = waiting(turn);
    gone.abort();
    await answered;
    c.text(ANSWER);
  });
  assert.equal(most, CALLER_WAITS_MAX);
});

test('#2780 MCP: a call whose client disconnects while it waits for its line ends at once, and doesn’t run', async () => {
  let left = -1;
  let reply = null;
  let asked = '';
  const { f } = await personAsks(QUESTION, async (c, id) => {
    asked = id;
    const u = new URL(c.mcpUrl).searchParams;
    const turn = arrange.liveTurn(c.rt, u.get('session'));
    const gone = new AbortController();
    const answered = handleMcp(c.rt, u.get('session'), message('react', { id, emoji: '👀' }, 'toolu_never'), u.get('turn'), gone.signal);
    await new Promise((r) => setImmediate(r));
    gone.abort();
    left = waiting(turn);
    reply = await answered;
    c.text(ANSWER);
  });
  assert.equal(left, 0, 'the wait ended as the client left');
  assert.equal(reply.error?.code, -32001);
  assert.deepEqual(reactionsOn(f, asked), [], 'the reaction wasn’t made');
});

test('#2780 MCP: a call still waiting for its line when its turn ends stops waiting then', async () => {
  let turn = null;
  let over = false;
  await personAsks(QUESTION, async (c, id) => {
    const u = new URL(c.mcpUrl).searchParams;
    turn = arrange.liveTurn(c.rt, u.get('session'));
    void handleMcp(c.rt, u.get('session'), message('react', { id, emoji: '👀' }, 'toolu_never'), u.get('turn')).then(() => {
      over = true;
    });
    await new Promise((r) => setImmediate(r));
    c.text(ANSWER);
  });
  assert.equal(waiting(turn), 0, 'its wait ended with the turn');
  assert.equal(over, true, 'and the call was answered');
});
