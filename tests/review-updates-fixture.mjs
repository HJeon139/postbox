// A room with a review whose comments are in every status, for the tests of what its author’s update does to them
// (#2217, tests/review-updates*.test.mjs): @author’s review, @critic’s comments on it, and its threads set as each test
// needs them.
import assert from 'node:assert/strict';
import * as arrange from './arrange.mjs';
import { base, setup } from './review-rereview-fixture.mjs';

/** Ten lines, each its own text, so a comment on any follows it. */
export const LINES = Array.from({ length: 10 }, (_v, i) => `Line ${i + 1} of the plan.`);
export const says = (/** @type {string} */ author, /** @type {string} */ text) => ({ author, text });
const GONE = { revision: 1, excerpt: 'The old line.', row: 0 };

/** A thread on a line. @param {string} id @param {any} [with_] */
export const on = (id, { line = 2, status = 'open', by = '@critic', more = [], gone = false } = {}) => ({
  id,
  line,
  status: gone && status === 'open' ? 'outdated' : status,
  comments: [says(by, 'Why?'), ...more],
  ...(gone ? { outdated: GONE } : {}),
});

/**
 * The room, with these threads on the review, at revision 2, every turn over. send: an update as @author sends it, whole
 * but for what’s given; short: { id, threads } alone.
 * @param {any[]} threads @param {Parameters<typeof setup>[0]} [onDeliver]
 */
export function room(threads, onDeliver) {
  const s = setup(onDeliver);
  const content = LINES.join('\n');
  arrange.setItem(s.rt, s.t.id, s.item().id, { revision: 2, block: { ...s.item().block, content, threads: structuredClone(threads) } });
  const call = (/** @type {any} */ block) => s.rt.toolsFor(s.author.id).update_block({ block });
  const ok = (/** @type {any} */ r) => {
    assert.equal(r.ok, true, r.message);
    return r.message;
  };
  return {
    ...s,
    call,
    send: async (/** @type {any} */ change) => ok(await call({ ...base, content: s.item().block.content, ...change })),
    short: async (/** @type {any[]} */ entries) => ok(await call({ id: 'plan', threads: entries })),
    words: (/** @type {string} */ id) => s.thread(id).comments.map((/** @type {any} */ c) => `${c.author} ${c.text}`),
    threads: () => s.item().block.threads,
  };
}
