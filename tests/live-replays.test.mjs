// #1975 slice 3, PR 1 (the plan reviewed in the room, 10 December 2026): each line written into a running Claude Code
// turn is owed its own replay, matched in the order the lines were written, and a replay marks only what its own line
// carried. No behavior changes yet: a turn’s own message is its one owed line. The events are delivery-routes’
// claude-code-stream-input (2.1.296), where a line written during a Bash call is replayed after the call’s result
// (line 6), after the turn’s own message (line 2), and both are answered in one turn with one result (line 11).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveTurns } from '../server/adapters/claude-live.mjs';
import { userLine } from '../server/adapters/claude-stdin.mjs';
import { Bus } from '../server/bus.mjs';
import { Delivery } from '../server/delivery.mjs';
import { Running } from '../server/running.mjs';
import { Store } from '../server/store.mjs';
import { fixture } from './claude-stdin-fixture.mjs';

const STREAM = fixture('delivery-routes/claude-code-stream-input');

test('the recording has two replays in one turn: its own message (2), and a line written during its Bash call (6)', () => {
  assert.deepEqual(
    STREAM.flatMap((e, i) => (e.isReplay ? [i + 1] : [])),
    [2, 6],
  );
  assert.equal(STREAM.filter((e) => e.type === 'result').length, 1);
});

test('a line with priority "next" says so, and one without carries no priority', () => {
  assert.equal(JSON.parse(userLine('Hi', { priority: 'next' })).priority, 'next');
  assert.equal(Object.hasOwn(JSON.parse(userLine('Hi')), 'priority'), false);
});

/** The router over a process that does nothing, recording what each replay marked. */
function router() {
  const marked = /** @type {(string[] | undefined)[]} */ ([]);
  const ctx = { live: { accepted: (/** @type {string[] | undefined} */ entries) => marked.push(entries) } };
  const read = Object.assign(() => {}, { owed: () => 0, holding: () => ({ subagents: 0, looping: false }), wrote: () => {} });
  const turns = /** @type {any} */ (
    liveTurns({ ctx, mapper: { push: () => {} }, end: () => {} }, { child: { stdin: {} }, read, exited: Promise.resolve(), procs: {} })
  );
  return { turns, marked };
}

test('#1975 each replay answers the oldest line still owed one: the turn’s own first, then a later line’s own entries', () => {
  const { turns, marked } = router();
  turns.push(STREAM[0]); // init
  turns.push(STREAM[1]); // the turn’s own message, replayed
  assert.deepEqual(marked, [undefined], 'its own message marks all the turn took');
  // A line written into the turn during its Bash call (lines 3 to 5), owed its replay.
  turns.current.owed.push({ own: false, entries: ['en_2'] });
  for (const e of STREAM.slice(2, 5)) turns.push(e);
  assert.equal(marked.length, 1, 'the tool’s own result isn’t a replay');
  turns.push(STREAM[5]);
  assert.deepEqual(marked, [undefined, ['en_2']], 'the later line marks only what it carried');
  turns.push(STREAM[5]);
  assert.equal(marked.length, 2, 'a replay with no line owed marks nothing');
});

test('Delivery.accepted narrowed to entries marks only those the turn took', () => {
  const store = new Store(null);
  store.emit('session', { id: 'se_b', handle: 'beta', personaId: 'p_beta', threadId: 'th_c', state: 'idle' });
  const running = new Running();
  running.begin({ sessionId: 'se_b' });
  const delivery = new Delivery({ store, bus: new Bus(), running, chainHeld: () => false, sizeOf: () => 0 });
  const a = delivery.send({ sessionId: 'se_b', threadId: 'th_c', source: 'mention', itemId: 'it_1', from: 'alpha' });
  const b = delivery.send({ sessionId: 'se_b', threadId: 'th_c', source: 'mention', itemId: 'it_2', from: 'alpha' });
  delivery.takeOne('se_b', a.id, 'tu_1');
  delivery.takeOne('se_b', b.id, 'tu_1');
  delivery.accepted('se_b', 'tu_1', [b.id]);
  const at = (/** @type {string} */ id) => delivery.inbox('se_b').find((e) => e.id === id)?.acceptedAt ?? null;
  assert.equal(at(a.id), null);
  assert.equal(typeof at(b.id), 'number');
});

test('#1975 with a later line owed before the turn’s own message is replayed, the first replay still answers the own message', () => {
  const { turns, marked } = router();
  turns.push(STREAM[0]); // init
  // Written in before the CLI echoed the turn’s own message: both are owed, the own one first.
  turns.current.owed.push({ own: false, entries: ['en_2'] });
  turns.push(STREAM[1]);
  assert.deepEqual(marked, [undefined], 'line 2 marks the turn’s own message, not the later line');
  assert.equal(turns.current.accepted, true);
  for (const e of STREAM.slice(2, 5)) turns.push(e);
  assert.deepEqual(marked, [undefined], 'the later line stays unmarked until its own replay');
  turns.push(STREAM[5]);
  assert.deepEqual(marked, [undefined, ['en_2']]);
});

// Recorded for this PR (claude 2.1.339, 10 December 2026): two priority "next" lines written during one Bash call are
// replayed separately, in the order written (lines 8 and 9), after the call’s result, and one result answers both.
const TWO = fixture('delivery-routes/claude-2.1.339-two-next-lines');

test('the two-line recording replays each line on its own, in order, in the turn that took them', () => {
  assert.deepEqual(
    TWO.flatMap((e, i) => (e.isReplay ? [[i + 1, e.message.content[0].text]] : [])),
    [
      [2, 'Run `sleep 12` in Bash, then reply with done.'],
      [8, 'Message one: reply with ALPHA-1.'],
      [9, 'Message two: reply with BRAVO-2.'],
    ],
  );
  assert.equal(TWO.filter((e) => e.type === 'result').length, 1);
  assert.match(TWO.findLast((e) => e.type === 'assistant')?.message.content[0].text ?? '', /ALPHA-1[\s\S]*BRAVO-2/);
});

test('#1975 two lines written during one tool call are each answered by their own replay, in order', () => {
  const { turns, marked } = router();
  turns.push(TWO[0]); // init
  turns.push(TWO[1]); // the turn’s own message, replayed
  // Both written during the Bash call (lines 3 to 7), each owed its replay.
  turns.current.owed.push({ own: false, entries: ['en_one'] }, { own: false, entries: ['en_two'] });
  for (const e of TWO.slice(2, 7)) turns.push(e);
  assert.deepEqual(marked, [undefined], 'nothing marked by the call’s own events');
  turns.push(TWO[7]);
  assert.deepEqual(marked, [undefined, ['en_one']], 'line 8 answers the first');
  turns.push(TWO[8]);
  assert.deepEqual(marked, [undefined, ['en_one'], ['en_two']], 'line 9 answers the second');
});
