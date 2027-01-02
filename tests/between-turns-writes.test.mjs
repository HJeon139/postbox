// #2146 (designs/architecture/background-processes.md, “Writes between turns”): a Claude Code process whose turn has
// ended while its background subagent runs may write with its token. What it writes lands in its last turn’s thread,
// stamped with the background period’s id, `<turn id>:bg`, and the next turn in the process, or the exit, records it
// once. What needs a turn stays refused, a deleted last thread refuses the write, and no write opens a turn. Through
// the normal turn path, with the real Claude Code adapter playing a hand-cut recording held between turns.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEEDS_TURN, settlePeriod, THREAD_GONE } from '../server/background-period.mjs';
import { handleMcp } from '../server/mcp.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, sleep, until } from './live-process-room.mjs';

const call = (/** @type {any} */ rt, /** @type {string} */ sessionId, /** @type {string} */ name, /** @type {any} */ args, /** @type {string} */ token) =>
  handleMcp(rt, sessionId, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token);

const SUBAGENT = fixture('background-subagent');
/**
 * Hand-cut from background-subagent (2.1.296): its first lines, to the Agent call’s result (line 23), with the
 * background subagent listed (line 20), then a result of our own making, so the first turn ends with only the subagent
 * holding the process open; then the subagent’s own Bash call (line 34), after which the test holds the CLI and makes
 * the subagent’s call to Postbox. Then the subagent’s end (lines 44 to 46), and the turn the CLI starts for it, to its
 * result (lines 47 to 58).
 */
const STREAM = [...SUBAGENT.slice(0, 23), { type: 'result', subtype: 'success', is_error: false, result: 'Started.' }, SUBAGENT[33], ...SUBAGENT.slice(43, 58)];
const HELD = 25;

/** A progress block, as a background subagent shows it. @param {string} id */
const progress = (id) => ({ id, type: 'progress', version: 1, title: 'Sweep', fallback: 'Sweep', steps: [{ id: 's1', label: 'Sweep', state: 'running' }] });

/**
 * A room whose first turn ended at its result, in a topic thread if asked, with its process held between turns by the
 * background subagent. @param {{ topic?: boolean }} [o]
 */
async function between({ topic = false } = {}) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([STREAM, 'block'], { pauseAfter: HELD, resume });
  let where = r.t.id;
  if (topic) {
    const root = r.rt.threads.addItem(r.t.id, { kind: 'user', text: 'Look into the sweep.' });
    where = r.rt.startTopic(r.t.id, root.id).threadId;
  }
  r.rt.sendMessage(where, { text: '@coder start the sweep in the background' });
  await until(
    () => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused && !r.rt.turns.has(r.se.id),
    'the first turn ended with its process running on',
  );
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  const lastTurn = /** @type {string} */ (r.store.state.sessions[r.se.id].lastTurnId);
  return { ...r, go, where, token: /** @type {string} */ (execution.token), lastTurn };
}

/** The work ledger’s publish entries, as they’re added. @param {any} rt */
function publishes(rt) {
  const seen = /** @type {any[]} */ ([]);
  const add = rt.ledger.add.bind(rt.ledger);
  rt.ledger.add = (/** @type {string} */ convId, /** @type {any} */ entry) => {
    if (entry.kind === 'publish') seen.push(entry);
    return add(convId, entry);
  };
  return seen;
}

test('#2146 a background subagent’s show_block between turns lands in the last turn’s thread, as background work', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, spawned, token, lastTurn, go } = await between();
  const recorded = publishes(rt);
  const shown = await call(rt, se.id, 'show_block', { block: progress('bk_sweep') }, token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const item = store.items(t.id).find((/** @type {any} */ i) => i.kind === 'block' && i.block.id === 'bk_sweep');
  assert.ok(item, 'the block is in the last turn’s thread');
  assert.equal(item.turnId, `${lastTurn}:bg`, 'stamped with the background period’s id');
  const steps = [{ id: 's1', label: 'Sweep', state: 'running', progress: { done: 3, total: 9 } }];
  const updated = await call(rt, se.id, 'update_block', { block: { ...progress('bk_sweep'), steps } }, token);
  assert.equal(updated.result?.isError, false, updated.result?.content[0].text);
  assert.equal(store.item(t.id, item.id)?.block.steps[0].progress?.done, 3, 'and its update applies');
  // The state machine is unchanged: nothing opened a turn, nothing was written into the process, and the agent is free.
  assert.equal(rt.turns.has(se.id), false, 'no turn opened');
  assert.equal(spawned[0].stdin.split('\n').filter(Boolean).length, 1, 'nothing more was written to the process');
  assert.equal(store.state.sessions[se.id].state, 'idle');
  go(); // the subagent ends, and the CLI starts a turn of its own for it
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
  const mine = recorded.filter((e) => e.itemId === item.id);
  assert.equal(mine.length, 1, 'the next turn’s end recorded the period’s block as published, once');
  assert.notEqual(mine[0].turnId, lastTurn, 'under that turn, which has a ledger entry of its own');
});

test('#2146 after a turn in a topic thread, a write between turns lands in that topic thread', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, token, where, lastTurn, go } = await between({ topic: true });
  assert.notEqual(where, t.id);
  const shown = await call(rt, se.id, 'show_block', { block: progress('bk_topic') }, token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const inTopic = store.items(where).find((/** @type {any} */ i) => i.kind === 'block' && i.block.id === 'bk_topic');
  assert.equal(inTopic?.turnId, `${lastTurn}:bg`, 'in the topic thread, with the period’s id');
  assert.equal(
    store.items(t.id).some((/** @type {any} */ i) => i.kind === 'block' && i.block.id === 'bk_topic'),
    false,
    'not in the session’s own thread',
  );
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});

test('#2146 a block that asks the person, ask_for_tool, open_topic, propose_agent and bring_to_conversation stay refused between turns', {
  timeout: 15_000,
}, async () => {
  const { rt, store, t, se, token, go } = await between();
  const before = store.items(t.id).length;
  const threads = Object.keys(store.state.threads).length;
  const asking = {
    choice: { id: 'c', type: 'choice', version: 1, fallback: 'Pick', options: [{ id: 'a', label: 'A' }] },
    form: { id: 'f', type: 'form', version: 1, fallback: 'Fill', fields: [{ id: 'x', label: 'X', kind: 'text' }] },
    confirm: { id: 'k', type: 'confirm', version: 1, fallback: 'Sure?', statement: 'Delete it.', confirmLabel: 'Delete' },
    review: { id: 'r', type: 'review', version: 1, fallback: 'Read', format: 'markdown', content: 'Draft', required: ['you'] },
  };
  for (const [type, block] of Object.entries(asking)) {
    const r = await call(rt, se.id, 'show_block', { block }, token);
    assert.equal(r.result?.isError, true, `a ${type} is refused`);
    assert.equal(r.result.content[0].text, NEEDS_TURN, `a ${type} is refused with the message`);
  }
  const root = store.items(t.id)[0];
  const others = {
    ask_for_tool: { tool: 'shell', why: 'To run the sweep.' },
    open_topic: { itemId: root.id, message: 'A topic.' },
    propose_agent: { handle: 'helper', description: 'Helps.' },
    bring_to_conversation: { text: 'Done.' },
  };
  for (const [name, args] of Object.entries(others)) {
    const r = await call(rt, se.id, name, args, token);
    assert.equal(r.result?.isError, true, `${name} is refused`);
    assert.equal(r.result.content[0].text, NEEDS_TURN, `${name} is refused with the message`);
  }
  assert.equal(store.items(t.id).length, before, 'nothing was added to the room');
  assert.equal(Object.keys(store.state.threads).length, threads, 'and no thread was opened');
  assert.equal(rt.turns.has(se.id), false, 'nor a turn');
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});

test('#2146 a write between turns whose last thread was deleted is refused', { timeout: 15_000 }, async () => {
  const { rt, store, se, token, where, go } = await between({ topic: true });
  // Deleting a conversation stops its agents, which revokes the token first: only its thread going alone reaches the rule.
  store.emit('remove', { kind: 'thread', id: where });
  const r = await call(rt, se.id, 'define_term', { term: 'Sweep', definition: 'The job.' }, token);
  assert.equal(r.result?.isError, true);
  assert.equal(r.result.content[0].text, THREAD_GONE);
  assert.deepEqual(store.state.glossary[where] ?? {}, {}, 'nothing written');
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});

test('#2146 a block’s @-mention between turns wakes no one, and no write opens a turn', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, spawned, token, go } = await between();
  const helper = rt.createPersona({ handle: 'helper', backend: 'claude-code' });
  rt.ensureSession(t.id, helper.id);
  const card = { id: 'bk_card', type: 'card', version: 1, fallback: '@helper the sweep is half done', body: '@helper the sweep is half done' };
  const r = await call(rt, se.id, 'show_block', { block: card }, token);
  assert.equal(r.result?.isError, false, r.result?.content[0].text);
  await sleep(20);
  const sessions = Object.values(store.state.sessions).filter((/** @type {any} */ s) => s.id !== se.id);
  for (const s of sessions) assert.equal(rt.delivery.waiting(/** @type {any} */ (s).id).length, 0, `@${/** @type {any} */ (s).handle} isn’t woken`);
  assert.equal(rt.turns.size, 0, 'no turn runs anywhere');
  assert.equal(spawned.length, 1, 'no process started');
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});

test('#2146 an ended process’s token, and another session’s, are refused a write', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, token, go } = await between();
  const other = rt.createPersona({ handle: 'other', backend: 'claude-code' });
  const theirs = rt.createThread({ projectId: 'p1', title: 'U', personaIds: [other.id] });
  const [them] = rt.sessions.in(theirs.id);
  const across = await call(rt, them.id, 'define_term', { term: 'A', definition: 'B' }, token);
  assert.equal(across.error?.code, -32001, 'this process’s token on another session is no one’s');
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
  const after = await call(rt, se.id, 'define_term', { term: 'A', definition: 'B' }, token);
  assert.equal(after.error?.code, -32001, 'an ended process’s token is no one’s');
  assert.deepEqual(store.state.glossary[t.id] ?? {}, {});
  assert.deepEqual(store.state.glossary[theirs.id] ?? {}, {});
});

test('#2146 a write between turns while the store is closed is refused by its write gate, before the allowed list', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, token, go } = await between();
  // Closed to writes without the outage’s own stop, which would revoke the token first (store-outage.mjs).
  Object.assign(store, { writable: false, cause: new Error('disk sync refused') });
  for (const block of [progress('bk_closed'), { id: 'c', type: 'choice', version: 1, fallback: 'Pick', options: [{ id: 'a', label: 'A' }] }]) {
    const r = await call(rt, se.id, 'show_block', { block }, token);
    assert.equal(r.result?.content[0].text, 'disk sync refused', `a ${block.type} is refused by closedTo`);
  }
  assert.equal((await call(rt, se.id, 'read_conversation', {}, token)).result?.isError, false, 'a read still runs');
  Object.assign(store, { writable: true, cause: null });
  assert.equal(
    store.items(t.id).some((/** @type {any} */ i) => i.kind === 'block' && ['bk_closed', 'c'].includes(i.block?.id)),
    false,
  );
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});

test('#2146 a process that exits with no next turn settles its period at the exit, once', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, token, lastTurn, children } = await between();
  const recorded = publishes(rt);
  const shown = await call(rt, se.id, 'show_block', { block: progress('bk_exit') }, token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const item = store.items(t.id).find((/** @type {any} */ i) => i.kind === 'block' && i.block?.id === 'bk_exit');
  // The process exits on its own, with no turn after the period, as a crash of the CLI would.
  const [child] = children;
  child.stdout.end();
  child.emit('exit', null, 'SIGKILL');
  child.emit('close', null, 'SIGKILL');
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
  const mine = recorded.filter((e) => e.itemId === item.id);
  assert.equal(mine.length, 1, 'the exit recorded the period’s block as published, once');
  assert.equal(mine[0].turnId, lastTurn, 'under the turn whose period it was');
  assert.equal(store.item(t.id, item.id)?.block.steps[0].state, 'stalled', 'and its running step stalls at the exit');
});

test('#2146 a call that came between turns, whose period a turn settled while its files were read, is refused', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, token, go } = await between();
  let release = () => {};
  const held = new Promise((r) => {
    release = () => r(undefined);
  });
  const read = rt.assets.blockFiles.bind(rt.assets);
  rt.assets.blockFiles = async (/** @type {any[]} */ ...a) => {
    await held;
    return read(...a);
  };
  const pending = call(rt, se.id, 'show_block', { block: progress('bk_late') }, token);
  await sleep(5);
  // A turn in the process settles meanwhile: it takes the period the call would land in, and opens its own.
  settlePeriod(rt, { id: 'tu_next', sessionId: se.id, threadId: t.id, token }, null);
  release();
  const r = await pending;
  assert.equal(r.result?.isError, true);
  assert.match(r.result.content[0].text, /stopped or has ended/);
  assert.equal(
    store.items(t.id).some((/** @type {any} */ i) => i.block?.id === 'bk_late'),
    false,
    'nothing lands in a period that’s settled',
  );
  rt.assets.blockFiles = read;
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});
