// #2780: which agent in a turn made a call to Postbox’s tools. Claude Code sends the call’s tool_use id in
// `_meta["claudecode/toolUseId"]` (as reported; server/mcp-call-by.mjs), and the stream reports the same id with the
// subagent call it’s under, so a subagent’s reaction or look is never taken for its parent’s. A call with no id, or
// one the stream never reports, keeps the guess (ending-reaction.mjs, noteSubagentEnd).

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { heldPrompts, whenCallSeen, whenSeen } from '../server/turn-work.mjs';
import { CALLER_WAIT_MS } from '../shared/limits.mjs';
import { ANSWER, ENDS, HELD, personAsks, personAsksTwice, QUESTION, said } from './ending-reaction-asked-fixture.mjs';
import { sleep } from './side-threads-fixture.mjs';

const REACT = 'mcp__postbox__react';
const READ = 'mcp__postbox__read_message';
const NO_ITEM = /There’s no item/;

/** The stream’s report of a subagent’s call, as Claude Code’s reads: under the Agent call `toolu_agent`. */
const subagents = (id, name, input) => ({ id, name, input, who: 'helper', parent: 'toolu_agent' });

/**
 * A call through Postbox’s MCP server, as Claude Code makes one, with its tool_use id in `_meta` when `useId` is
 * given: the text the agent reads.
 */
async function mcp(c, name, args, useId) {
  const u = new URL(c.mcpUrl).searchParams;
  const _meta = useId ? { 'claudecode/toolUseId': useId } : undefined;
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta } };
  return (await handleMcp(c.rt, u.get('session'), call, u.get('turn'))).result.content[0].text;
}

test('#2780 S5 MCP: a subagent’s failed ending reaction doesn’t keep its parent’s from ending the turn', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    c.toolUse(subagents('toolu_s1', REACT, { id: 'it_nope', emoji: '👍', end: true }));
    told.push(await mcp(c, 'react', { id: 'it_nope', emoji: '👍', end: true }, 'toolu_s1'));
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_p1'));
    c.text(' I’m not replying.');
  });
  assert.match(told[0], NO_ITEM);
  assert.match(told[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780 S5 in process: a subagent’s failed ending reaction doesn’t keep its parent’s from ending the turn', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    c.toolUse(subagents('toolu_s1', REACT, { id: 'it_nope', emoji: '👍', end: true }));
    c.tools.react({ id: 'it_nope', emoji: '👍', end: true }, {}, 'subagent');
    c.tools.react({ id, emoji: '✅', end: true }, {}, 'own');
    c.text(' I’m not replying.');
  });
  assert.match(answers[0], NO_ITEM);
  assert.match(answers[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780 S6 MCP: a subagent’s look after the parent answered doesn’t hold the parent’s ending reaction', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    c.toolUse(subagents('toolu_s1', READ, { id }));
    await mcp(c, 'read_message', { id }, 'toolu_s1');
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_p1'));
    c.text(' I’m not replying.');
  });
  assert.match(told[0], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780 S6 in process: a subagent’s look after the parent answered doesn’t hold the parent’s ending reaction', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    c.tools.read_message({ id }, {}, 'subagent');
    c.tools.react({ id, emoji: '✅', end: true }, {}, 'own');
    c.text(' I’m not replying.');
  });
  assert.match(answers[0], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780 MCP: the parent’s own look after its answer, known by its id, still holds its ending reaction', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text('Let me look.');
    c.toolUse({ id: 'toolu_p0', name: READ, input: { id } });
    await mcp(c, 'read_message', { id }, 'toolu_p0');
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_p1'));
    c.text(` ${ANSWER}`);
  });
  assert.match(told[0], HELD);
  assert.deepEqual(said(f, 'alpha'), [`Let me look. ${ANSWER}`]);
});

/** Two of the person’s questions in one turn; a subagent’s ending reaction fails, then the parent answers and ends twice. */
async function s11(play) {
  const told = [];
  const { f, answers } = await personAsksTwice(QUESTION, '@alpha And revision 3?', async (c, [first]) => {
    c.text(ANSWER);
    c.toolUse(subagents('toolu_s1', REACT, { id: 'it_nope', emoji: '👍', end: true }));
    told.push(await play(c, 'toolu_s1', { id: 'it_nope', emoji: '👍', end: true }, 'subagent'));
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id: first, emoji: '✅', end: true } });
    told.push(await play(c, 'toolu_p1', { id: first, emoji: '✅', end: true }, 'own'));
    c.text(' Revision 3: solid blue.');
    c.toolUse({ id: 'toolu_p2', name: REACT, input: { id: first, emoji: '✅', end: true } });
    told.push(await play(c, 'toolu_p2', { id: first, emoji: '✅', end: true }, 'own'));
    c.text(' I’m not replying.');
  });
  // In process, the fixture’s react keeps what each call answered in `answers`.
  return { f, told: told.every((t) => typeof t === 'string') ? told : answers };
}

test('#2780 S11 MCP: after a subagent’s failed ending reaction, the parent’s held answer ends on its next reaction', async () => {
  const { f, told } = await s11((c, useId, args) => mcp(c, 'react', args, useId));
  assert.match(told[0], NO_ITEM);
  assert.match(told[1], HELD);
  assert.match(told[2], ENDS);
  assert.deepEqual(said(f, 'alpha').slice(-1), [`${ANSWER} Revision 3: solid blue.`]);
});

test('#2780 S11 in process: after a subagent’s failed ending reaction, the parent’s held answer ends on its next reaction', async () => {
  const { f, told } = await s11((c, _useId, args, by) => c.tools.react(args, {}, by));
  assert.match(told[0], NO_ITEM);
  assert.match(told[1], HELD);
  assert.match(told[2], ENDS);
  assert.deepEqual(said(f, 'alpha').slice(-1), [`${ANSWER} Revision 3: solid blue.`]);
});

test('#2780 MCP: a subagent’s ending reaction that reaches Postbox before the stream reports it isn’t its parent’s', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    const early = mcp(c, 'react', { id, emoji: '👍', end: true }, 'toolu_s1');
    await sleep(20); // on main the call has run by now, before the stream said whose it was
    c.toolUse(subagents('toolu_s1', REACT, { id, emoji: '👍', end: true }));
    told.push(await early);
    c.text(' More of the parent’s report.');
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_p1'));
    c.text(' I’m not replying.');
  });
  assert.match(told[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), [`${ANSWER} More of the parent’s report.`]);
});

test('#2780 MCP: the parent’s own ending reaction ends its turn while a subagent’s reported one hasn’t reached Postbox', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    c.toolUse(subagents('toolu_s1', REACT, { id, emoji: '👍', end: true }));
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_p1'));
    c.text(' I’m not replying.');
    told.push(await mcp(c, 'react', { id, emoji: '👍', end: true }, 'toolu_s1'));
  });
  assert.match(told[0], ENDS);
  assert.match(told[1], ENDS, 'the subagent is told its own end');
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780 S5 MCP: a subagent’s failed ending reaction that names itself is counted off for a parent’s that doesn’t', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    c.toolUse(subagents('toolu_s1', REACT, { id: 'it_nope', emoji: '👍', end: true }));
    told.push(await mcp(c, 'react', { id: 'it_nope', emoji: '👍', end: true }, 'toolu_s1'));
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }));
    c.text(' I’m not replying.');
  });
  assert.match(told[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780 MCP: a subagent’s look after the parent’s ending reaction doesn’t reopen the parent’s turn', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_p1'));
    c.toolUse(subagents('toolu_s1', READ, { id }));
    await mcp(c, 'read_message', { id }, 'toolu_s1');
    c.text(' I’m not replying.');
  });
  assert.match(told[0], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780 MCP: a subagent’s ending reaction before its parent answered is told it ends, not held for the parent', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.toolUse(subagents('toolu_s1', REACT, { id, emoji: '👍', end: true }));
    told.push(await mcp(c, 'react', { id, emoji: '👍', end: true }, 'toolu_s1'));
    c.text(ANSWER);
    c.toolUse({ id: 'toolu_p1', name: REACT, input: { id, emoji: '✅', end: true } });
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_p1'));
    c.text(' I’m not replying.');
  });
  assert.match(told[0], ENDS, 'the parent’s hold isn’t the subagent’s');
  assert.match(told[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2780: a call waiting for its line holds no permission prompt open', async () => {
  const turn = {};
  const call = whenCallSeen(turn, 'toolu_a', 10);
  const prompt = whenSeen(turn, 'toolu_b', 10);
  assert.equal(heldPrompts(turn), 1, 'only the prompt counts toward PROMPT_HOLDS_MAX');
  // The waits’ timers don’t hold the process open; the server’s own handles do. Here, this does, or Node 22’s runner
  // ends the file with the waits still pending.
  const alive = setInterval(() => {}, 1000);
  try {
    assert.deepEqual(await Promise.all([call, prompt]), [null, null]);
  } finally {
    clearInterval(alive);
  }
});

test('#2780 MCP: a call whose id the stream never reports waits its bound, then is judged as before', async () => {
  const told = [];
  let before = null;
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    mock.timers.enable({ apis: ['setTimeout'] });
    let done = false;
    const call = mcp(c, 'react', { id, emoji: '✅', end: true }, 'toolu_never');
    void call.then(() => {
      done = true;
    });
    mock.timers.tick(CALLER_WAIT_MS - 1);
    await new Promise((r) => setImmediate(r));
    before = done;
    mock.timers.tick(1);
    mock.timers.reset();
    told.push(await call);
    c.text(' I’m not replying.');
  });
  assert.equal(before, false, 'it waited for the stream up to its bound');
  assert.match(told[0], ENDS, 'with no subagent’s reaction counted, it’s the parent’s, as on main');
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});
