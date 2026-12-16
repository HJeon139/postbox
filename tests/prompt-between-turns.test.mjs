// A background subagent’s permission prompt once its agent’s turn has ended (#1614, server/prompt-asker.mjs): the person is
// asked, as during a turn, and only for a call its process’s stream showed. Claude Code 2.1.339 does ask then, through
// the prompt tool. subagent-stopped.jsonl gives the subagent; its second call is written after the recorded one’s shape.

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { askerOf, joinProcess, outlivesTurn, stillAsks } from '../server/prompt-asker.mjs';
import { answerCall, seeCall } from '../server/turn-work.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, sleep, until } from './live-process-room.mjs';

// A prompt for a call nothing has shown waits on a timer that doesn’t keep Node running, as a server’s socket does.
const running = setInterval(() => {}, 1000);
after(() => clearInterval(running));

const LINES = fixture('subagent-stopped');
const SHOWN = LINES.find((e) => e.parent_tool_use_id && e.type === 'assistant');
const CALL = { tool_use_id: 'toolu_second', tool_name: 'Bash', input: { command: 'touch second.txt' } };
const second = structuredClone(SHOWN);
second.message.content = [{ type: 'tool_use', id: CALL.tool_use_id, name: CALL.tool_name, input: CALL.input }];
const result = LINES.find((e) => e.type === 'result');
const reply = LINES.slice(
  0,
  LINES.findIndex((e) => e.subtype === 'task_updated'),
);

/** @coder with its turn over and its subagent at work, which then makes a second call. `after`: what the CLI sends next, at
 * `go` with `hold`. */
async function between(/** @type {any[]} */ after = [], hold = false) {
  let go = () => {};
  const resume = new Promise((done) => {
    go = () => done(undefined);
  });
  const r = room([[...reply, result, second, ...after], 'block'], hold ? { pauseAfter: reply.length + 2, resume } : {});
  r.rt.sendMessage(r.t.id, { text: '@coder have a subagent run the job' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && !r.rt.turns.has(r.se.id), 'the turn ended with its process running on');
  const { token } = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  const ask = async (/** @type {any} */ args = CALL, /** @type {string} */ t = token) => {
    const message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'permission_prompt', arguments: args } };
    const answer = /** @type {any} */ (await handleMcp(r.rt, r.se.id, message, t));
    return answer.error ? answer : JSON.parse(answer.result.content[0].text);
  };
  const cards = () => r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'permission');
  const state = () => r.store.state.sessions[r.se.id];
  return { ...r, ask, cards, state, token, go };
}

test('the person is asked, their answer reaches the call, and the agent is free again', { timeout: 15_000 }, async () => {
  const { rt, t, ask, cards, state } = await between();
  const answer = ask();
  await until(() => cards().length === 1, 'a card');
  assert.equal(state().state, 'needs');
  assert.deepEqual(cards()[0].input, CALL.input, 'the call as its stream showed it');
  assert.ok(cards()[0].who, 'it says a subagent asks');
  rt.resolvePermission(t.id, cards()[0].id, 'allow');
  assert.deepEqual(await answer, { behavior: 'allow', updatedInput: CALL.input });
  assert.equal(state().state, 'idle');
});

test('only for the call its stream showed, as it showed it, and once', { timeout: 20_000 }, async () => {
  const { rt, t, ask, cards, token } = await between();
  assert.match((await ask({ ...CALL, input: { command: 'rm -rf /' } })).message, /isn’t that of the call/);
  assert.match((await ask({ ...CALL, tool_name: 'Write' })).message, /isn’t that of the call/);
  assert.match((await ask({ ...CALL, tool_use_id: 'toolu_made_up' })).message, /it saw no call/);
  assert.ok((await ask(CALL, `${token}x`)).error, 'another token is no one’s');
  assert.equal(cards().length, 0);
  const answer = ask();
  await until(() => cards().length === 1, 'the real one');
  assert.match((await ask()).message, /already asked/);
  rt.resolvePermission(t.id, cards()[0].id, 'deny');
  assert.equal((await answer).behavior, 'deny');
  assert.match((await ask()).message, /already asked/, 'nor after the answer');
  assert.equal(cards().length, 1);
});

test('a call that has its result can’t be asked for', { timeout: 15_000 }, async () => {
  const done = { type: 'user', parent_tool_use_id: SHOWN.parent_tool_use_id, message: { content: [{ type: 'tool_result', tool_use_id: CALL.tool_use_id }] } };
  const { ask, cards } = await between([done]);
  await sleep(20);
  assert.match((await ask()).message, /already has its result/);
  assert.equal(cards().length, 0);
});

test('its card waits through a turn of its agent’s, and the process’s end expires it', { timeout: 15_000 }, async () => {
  const { rt, se, ask, cards, state, children, spawned, go } = await between([LINES[0], { ...result, result: 'A turn of the CLI’s own.' }], true);
  let turns = 0;
  rt.bus.on('turn.ended', () => turns++);
  const answer = ask();
  await until(() => cards().length === 1, 'a card');
  go();
  await until(() => turns === 1 && !rt.turns.has(se.id), 'a turn began and ended in the process');
  await sleep(20);
  assert.equal(spawned.length, 1);
  assert.equal(cards()[0].status, 'open');
  assert.equal(state().needs?.itemId, cards()[0].id, 'and it’s what the agent needs the person for');
  children[0].ended = true;
  children[0].emit('exit', null, 'SIGKILL');
  children[0].emit('close', null, 'SIGKILL');
  assert.equal((await answer).behavior, 'deny');
  assert.equal(cards()[0].status, 'expired');
});

test('Stop expires it, and nothing can be asked in a process being ended', { timeout: 15_000 }, async () => {
  const { rt, se, ask, cards } = await between();
  const answer = ask();
  await until(() => cards().length === 1, 'a card');
  rt.stop(se.id, { by: 'you', jobs: 'stop' });
  assert.ok((await ask()).error, 'its token is refused from now');
  assert.equal((await answer).behavior, 'deny');
  assert.equal(cards()[0].status, 'expired');
});

test('a prompt that was waiting for its call as the process was stopped is refused', { timeout: 20_000 }, async () => {
  const { rt, t, se, store, ask } = await between();
  const answer = ask({ ...CALL, tool_use_id: 'toolu_late' });
  await sleep(10);
  rt.stop(se.id, { by: 'you', jobs: 'stop' });
  assert.match((await answer).message, /The turn has ended/);
  assert.ok(!store.items(t.id).some((/** @type {any} */ i) => i.variant === 'prompt-refused'), 'with no line in the room about it');
});

test('the agent’s own card still goes with its turn, though its process runs on', { timeout: 15_000 }, async () => {
  let go = () => {};
  const resume = new Promise((done) => {
    go = () => done(undefined);
  });
  const { rt, t, se, spawned } = room([[...reply, result], 'block'], { pauseAfter: reply.length, resume });
  rt.sendMessage(t.id, { text: '@coder have a subagent run the job' });
  await until(() => spawned[0]?.paused, 'its turn runs');
  const own = rt.requestPermission(se.id, { tool: 'Bash', input: { command: 'ls' }, summary: 'run ls' });
  const subagents = rt.requestPermission(se.id, { tool: 'Bash', input: { command: 'ls' }, summary: 'run ls', agentId: SHOWN.parent_tool_use_id });
  await until(() => rt.permissionWaits.size === 2, 'both cards');
  go();
  assert.equal((await own).allow, false);
  assert.equal(rt.running.executionOf(se.id)?.outlived, true);
  assert.equal(rt.permissionWaits.size, 1, 'its subagent’s waits on');
  rt.stop(se.id, { by: 'you', jobs: 'stop' });
  assert.equal((await subagents).allow, false);
});

test('nobody asks between turns but a process that outlived its turn, and a prompt taken as it was ended has no one left', () => {
  const turns = new Map();
  /** @type {any} */
  const execution = { outlived: false, retiring: false };
  const rt = { turns, running: { executionOf: () => execution } };
  const [a, b, other] = ['a', 'b', 'other'].map((id) => ({ id, sessionId: 's' }));
  joinProcess(a, execution);
  assert.equal(askerOf(rt, 's'), undefined, 'its first turn left with no process running on');
  execution.outlived = true;
  assert.equal(askerOf(rt, 's'), a);
  joinProcess(b, execution);
  turns.set('s', b);
  assert.equal(askerOf(rt, 's'), b);
  assert.equal(stillAsks(rt, a), true, 'another turn of the same process asks for it');
  turns.set('s', other);
  assert.equal(stillAsks(rt, a), false, 'a turn that shares no calls with it doesn’t');
  turns.clear();
  assert.equal(outlivesTurn({ process: execution }), true);
  execution.retiring = true;
  assert.equal(stillAsks(rt, a), false);
  assert.equal(outlivesTurn({ process: execution }), false);
  assert.equal(outlivesTurn({}), false, 'the agent’s own card goes with its turn');
});

test('a process’s next turn has the calls that still wait for a result, and none of the answered ones', () => {
  /** @type {any} */
  const execution = { outlived: true, retiring: false };
  const [first, next] = ['a', 'b'].map((id) => /** @type {any} */ ({ id, sessionId: 's' }));
  joinProcess(first, execution);
  for (const id of ['done', 'open']) seeCall(first, { id, name: 'Bash', input: {}, parent: 'agent' });
  answerCall(first, 'done');
  joinProcess(next, execution);
  assert.deepEqual([...next.seenCalls.keys()], ['open']);
});
