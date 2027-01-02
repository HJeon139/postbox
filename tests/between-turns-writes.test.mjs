// #2146 (designs/architecture/background-processes.md, “Writes between turns”): a Claude Code process whose turn has
// ended while its background subagent runs may write with its token. What it writes lands in its last turn’s thread,
// stamped with the background period’s id, `<turn id>:bg`, and the next turn in the process, or the exit, records it
// once. What needs a turn stays refused, a deleted last thread refuses the write, and no write opens a turn. Through
// the normal turn path, with the real Claude Code adapter playing a hand-cut recording held between turns.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEEDS_TURN, settlePeriod, THREAD_GONE } from '../server/background-period.mjs';
import { between, call, progress, publishes } from './between-turns-room.mjs';
import { sleep, until } from './live-process-room.mjs';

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

test('#2146 an update_app between turns moves the app under the background period it lands in', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, token, lastTurn, go } = await between();
  const shown = await call(rt, se.id, 'show_app', { id: 'sweep', title: 'Sweep', code: '<p>0 of 9</p>' }, token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const itemOf = () => store.items(t.id).find((/** @type {any} */ i) => i.kind === 'block' && i.block?.id === 'sweep');
  assert.equal(itemOf()?.turnId, `${lastTurn}:bg`);
  // A turn in the process settles that period and opens its own; then the subagent shows more, and updates its app.
  settlePeriod(rt, { id: 'tu_next', sessionId: se.id, threadId: t.id, token }, null);
  await call(rt, se.id, 'show_block', { block: progress('bk_after') }, token);
  const updated = await call(rt, se.id, 'update_app', { id: 'sweep', code: '<p>3 of 9</p>' }, token);
  assert.equal(updated.result?.isError, false, updated.result?.content[0].text);
  assert.match(updated.result.content[0].text, /newest point/, 'the app moved');
  assert.equal(itemOf()?.turnId, 'tu_next:bg', 'stamped with the period it landed in, under that period’s sender line');
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});

/**
 * A turn’s end that mustn’t take the period: the period stays open where it was, and a write lands in it, recorded once
 * by the turn that does take it. @param {(r: any, topic: string) => void} ends  the turn’s end, in a topic thread
 */
async function periodStays(ends) {
  const r = await between();
  const recorded = publishes(r.rt);
  const root = r.rt.threads.addItem(r.t.id, { kind: 'user', text: 'Elsewhere.' });
  const topic = r.rt.startTopic(r.t.id, root.id).threadId;
  const period = r.rt.running.executionOf(r.se.id).period;
  ends(r, topic);
  assert.equal(r.rt.running.executionOf(r.se.id).period, period, 'the period is as it was');
  assert.equal(period.abort.signal.aborted, false, 'and still takes writes');
  const shown = await call(r.rt, r.se.id, 'show_block', { block: progress('bk_stays') }, r.token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const item = r.store.items(r.t.id).find((/** @type {any} */ i) => i.block?.id === 'bk_stays');
  assert.equal(item?.turnId, `${r.lastTurn}:bg`, 'in the last turn’s thread, under its period');
  r.go();
  await until(() => !r.rt.running.executionOf(r.se.id), 'the process exited');
  assert.equal(recorded.filter((e) => e.itemId === item.id).length, 1, 'recorded once, by the turn that took the period');
}

test('#2146 a turn that didn’t run in the process, holding another token, doesn’t take its period', { timeout: 15_000 }, async () => {
  await periodStays((r, topic) => settlePeriod(r.rt, { id: 'tu_elsewhere', sessionId: r.se.id, threadId: topic, token: 'another-token' }, null));
});

test('#2146 a turn whose message the process never took doesn’t take its period', { timeout: 15_000 }, async () => {
  const notTaken = Object.assign(new Error('The agent’s process ended before it took the message.'), { name: 'AbortError', notTaken: true });
  await periodStays((r, topic) => settlePeriod(r.rt, { id: 'tu_untaken', sessionId: r.se.id, threadId: topic, token: r.token }, notTaken));
});
