// #2113: wroteOnlyTo (server/reply-back.mjs), read at every turn's start and at the end of one that only wrote, filtered
// every item of the thread to find the agent's replies since its last one that did work: 17 ms a turn at 300,000 items.
// Only the replies after that one count, so it reads back from the end and stops there.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wroteOnlyTo } from '../server/reply-back.mjs';

const rtOf = (/** @type {any[]} */ items) => ({ store: { pending: { items: () => items } } });
const se = { id: 'se_me' };

/** The rule as main wrote it, a whole-thread pass: the reference the tail read must agree with. */
function reference(/** @type {any[]} */ items, /** @type {string | null} */ turnId) {
  const mine = items.filter((x) => x.kind === 'agent' && x.sessionId === se.id && x.turnId !== turnId && x.text?.trim());
  const from = mine.findLastIndex((x) => !Array.isArray(x.wordsOnly)) + 1;
  return [...new Set(mine.slice(from).flatMap((x) => x.wordsOnly))];
}

/** A small seeded generator, so a failure names the case that made it. @param {number} seed */
function random(seed) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

test('#2113 wroteOnlyTo agrees with the whole-thread rule on 2,000 random threads', () => {
  for (let seed = 1; seed <= 2000; seed++) {
    const r = random(seed);
    const pick = (/** @type {any[]} */ xs) => xs[Math.floor(r() * xs.length)];
    const items = Array.from({ length: Math.floor(r() * 30) }, (_, i) => {
      if (r() < 0.3) return { kind: 'user', id: `it_${i}`, text: 'go' };
      const words = r() < 0.6 ? { wordsOnly: Array.from({ length: Math.floor(r() * 3) }, () => pick(['beta', 'gamma', 'delta'])) } : {};
      return {
        kind: pick(['agent', 'agent', 'block']),
        id: `it_${i}`,
        sessionId: pick(['se_me', 'se_me', 'se_other']),
        turnId: pick(['tu_1', 'tu_2', 'tu_3']),
        text: pick(['done', '  ', '', undefined]),
        ...words,
      };
    });
    const turnId = pick([null, 'tu_1', 'tu_3']);
    assert.deepEqual(wroteOnlyTo(rtOf(items), se, 'th_1', turnId), reference(items, turnId), `seed ${seed}`);
  }
});

test('#2113 wroteOnlyTo reads back only to the agent’s last reply that did work', () => {
  const old = Array.from({ length: 1000 }, (_, i) => ({ kind: 'user', id: `it_old${i}`, text: 'earlier' }));
  const recent = [
    { kind: 'agent', id: 'it_w', sessionId: 'se_me', turnId: 'tu_1', text: 'I fixed it.' },
    { kind: 'agent', id: 'it_x', sessionId: 'se_me', turnId: 'tu_2', text: 'Thanks, beta.', wordsOnly: ['beta'] },
    { kind: 'user', id: 'it_y', text: 'ok' },
    { kind: 'agent', id: 'it_z', sessionId: 'se_me', turnId: 'tu_3', text: 'Over to gamma.', wordsOnly: ['gamma', 'beta'] },
  ];
  // Reading any item before the last reply that did work throws.
  const items = new Proxy([...old, ...recent], {
    get(list, key) {
      if (typeof key === 'string' && /^\d+$/.test(key) && Number(key) < old.length) throw new Error(`read item ${key}, before the last reply that did work`);
      return Reflect.get(list, key);
    },
  });
  assert.deepEqual(wroteOnlyTo(rtOf(items), se, 'th_1'), ['beta', 'gamma']);
});
