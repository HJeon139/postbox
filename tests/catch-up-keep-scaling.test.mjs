// What a catch-up left out, for an agent far behind in a long room (#2083, server/catch-up-keep.mjs, leftOut). It found
// the newest item left out by spreading every one into Math.max, which threw “Maximum call stack size exceeded” at
// 300,000 items, and by an indexOf over the conversation for each, which is the square of the room.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leftOut } from '../server/catch-up-keep.mjs';

const item = (i) => ({ id: `it${i}`, kind: i % 3 ? 'agent' : 'user', text: `line ${i}` });

test('what was left out is told for 300,000 items, and where to read on from', () => {
  const items = Array.from({ length: 300_000 }, (_, i) => item(i));
  const left = items.slice(0, 299_960).map((it) => ({ item: it, line: it.text }));
  const said = leftOut([], left, items, 'critic');
  assert.match(said, /read_conversation with skip: 40 has them/);
  assert.match(said, /199973 messages from other agents/);
});

test('the newest item left out is found in one pass over what was left, not one over the room for each', () => {
  // Counted in reads of the conversation’s list: a walk of it for each item left out reads the square of the room.
  const readsFor = (n) => {
    const plain = Array.from({ length: n }, (_, i) => item(i));
    let reads = 0;
    const items = new Proxy(plain, {
      get(list, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
        return Reflect.get(list, key);
      },
    });
    const left = plain.slice(0, n - 10).map((it) => ({ item: it, line: 'a line' }));
    assert.match(leftOut([], left, items, 'critic'), /skip: 10 /);
    return reads;
  };
  const [small, large] = [1000, 10_000].map(readsFor);
  assert.ok(large <= 12 * small + 100, `reads of the conversation’s list: ${small} at 1,000 items, ${large} at 10,000`);
});

test('entries with no item, and nothing left out with one, read as before', () => {
  const items = [item(0), item(1), item(2)];
  assert.match(leftOut([], [{ item: null, line: 'a thread’s line' }], items, 'critic'), /read_conversation has them/);
  assert.match(leftOut([], [{ item: items[1], line: 'x' }], items, 'critic'), /skip: 1 /);
});
