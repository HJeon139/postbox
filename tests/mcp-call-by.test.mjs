// #2780, from the review of server/mcp-call-by.mjs: a call names its tool_use id in `_meta`, which the agent sends, so
// an id is trusted only for the call it names: the same Postbox tool, still open, and named once. A crafted or reused
// id (a subagent’s Read, a parent’s Bash, a call already answered or already named) says nothing of who made the call,
// which is then judged as one that named none (ending-reaction.mjs, noteSubagentEnd).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { ANSWER, ENDS, HELD, personAsks, QUESTION, said } from './ending-reaction-asked-fixture.mjs';

const REACT = 'mcp__postbox__react';

/** The stream’s report of a subagent’s call, as Claude Code’s reads: under the Agent call `toolu_agent`. */
const subagents = (id, name, input) => ({ id, name, input, who: 'helper', parent: 'toolu_agent' });

/** A call through Postbox’s MCP server, as Claude Code makes one, with `useId` in `_meta`: the text the agent reads. */
async function mcp(c, name, args, useId) {
  const u = new URL(c.mcpUrl).searchParams;
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { 'claudecode/toolUseId': useId } } };
  return (await handleMcp(c.rt, u.get('session'), call, u.get('turn'))).result.content[0].text;
}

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
