// #2752: an ending reaction made through Postbox’s MCP server, as Claude Code makes it, or on a host. Each call is noted
// once, where its tool runs (empty-reply.mjs, notedTools), so one subagent’s reaction counts off one subagent, never two.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { ANSWER, ENDS, HELD, personAsks, QUESTION, said } from './ending-reaction-asked-fixture.mjs';
import { rig, running, settled, until } from './remote-turns-helpers.mjs';

const REACT = 'mcp__postbox__react';

/** A call through Postbox’s MCP server, as Claude Code makes one: the text the agent reads. */
async function mcp(c, name, args) {
  const u = new URL(c.mcpUrl).searchParams;
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
  return (await handleMcp(c.rt, u.get('session'), call, u.get('turn'))).result.content[0].text;
}

test('#2752 MCP: a subagent’s held reaction counts off one subagent', async () => {
  let left = null;
  await personAsks(QUESTION, async (c, id) => {
    c.toolUse({ id: 'u1', name: REACT, who: 'h1', input: { id, emoji: '👍', end: true } });
    c.toolUse({ id: 'u2', name: REACT, who: 'h2', input: { id, emoji: '❓', end: true } });
    assert.match(await mcp(c, 'react', { id, emoji: '👍', end: true }), HELD);
    left = [...c.rt.turns.values()][0].subagentEnds;
  });
  assert.equal(left, 1);
});

test('#2752 host: a subagent’s ending reaction counts off one subagent', async () => {
  const r = rig();
  const turn = await running(r, '@coder what color was revision 1?');
  const mine = r.store.items(r.t.id).find((i) => i.kind === 'user');
  const live = r.rt.turns.get(r.se().id);
  live.subagentEnds = 2; // as two subagents’ calls, reported, count them (ending-reaction.mjs, noteSubagentEnd)
  const call = r.d.tool(turn, 'react', { id: mine.id, emoji: '👍', end: true });
  await until(() => r.link.sent.some((m) => m.type === 'reply' && m.id === call), 'the reply');
  assert.equal(live.subagentEnds, 1);
  r.d.end(turn);
  await settled(r);
});

test('#2752 MCP: two subagents report, the first held for the parent’s report: the second’s doesn’t end the parent', async () => {
  const told = [];
  const { f } = await personAsks('@alpha edit terms.md', async (c, id) => {
    c.activity({ id: 's1', label: 'Edit terms.md', state: 'done' });
    c.toolUse({ id: 'u1', name: REACT, who: 'h1', input: { id, emoji: '👍', end: true } });
    c.toolUse({ id: 'u2', name: REACT, who: 'h2', input: { id, emoji: '❓', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '👍', end: true }));
    c.text('terms.md is done.');
    told.push(await mcp(c, 'react', { id, emoji: '❓', end: true }));
    c.text(' And the tests pass.');
    c.toolUse({ id: 'u3', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }));
    c.text(' I’m not replying.');
  });
  assert.match(told[0], /You haven’t said what you did this turn/);
  assert.match(told[2], ENDS);
  assert.deepEqual(said(f, 'alpha'), ['terms.md is done. And the tests pass.']);
});

test('#2752 MCP: two subagents, the first held for the person’s answer: the second’s doesn’t end the parent', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.toolUse({ id: 'u1', name: REACT, who: 'h1', input: { id, emoji: '👍', end: true } });
    c.toolUse({ id: 'u2', name: REACT, who: 'h2', input: { id, emoji: '❓', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '👍', end: true }));
    c.text(ANSWER);
    told.push(await mcp(c, 'react', { id, emoji: '❓', end: true }));
    c.text(' And revision 3 was blue.');
    c.toolUse({ id: 'u3', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }));
    c.text(' I’m not replying.');
  });
  assert.match(told[0], HELD);
  assert.match(told[2], ENDS);
  assert.deepEqual(said(f, 'alpha'), [`${ANSWER} And revision 3 was blue.`]);
});

test('#2752 MCP: one subagent’s ending reaction after the parent’s answer doesn’t end the parent', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.tools.read_message({ id });
    c.text(ANSWER);
    c.toolUse({ id: 'u1', name: REACT, who: 'helper', input: { id, emoji: '👍', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '👍', end: true }));
    c.text(' More of the parent’s report.');
    c.toolUse({ id: 'u2', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }));
    c.text(' I’m not replying.');
  });
  assert.match(told[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), [`${ANSWER} More of the parent’s report.`]);
});

test('#2780 MCP: a call refused late, as the store closed while its files were read, still means the turn goes on', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }));
    const { store, assets } = c.rt;
    const read = assets.blockFiles;
    assets.blockFiles = async (...args) => {
      store.writable = false;
      store.cause = Object.assign(new Error('Postbox can’t write its event log (EIO).'), { code: 'EIO' });
      return read.apply(assets, args);
    };
    told.push(await mcp(c, 'show_block', { block: { id: 'b1', type: 'card', version: 1, fallback: 'x', body: 'x' } }));
    assets.blockFiles = read;
    store.writable = true;
    store.cause = null;
    c.text(' One more thing: revision 3 was blue.');
  });
  assert.match(told[0], ENDS);
  assert.match(told[1], /EIO/);
  assert.deepEqual(said(f, 'alpha'), [`${ANSWER} One more thing: revision 3 was blue.`]);
});
