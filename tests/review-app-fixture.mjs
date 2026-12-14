// A room whose author shows an app and a review of it (#2221), each turn open until the test ends it.
import assert from 'node:assert/strict';
import { BASE, room } from './review-required-fixture.mjs';

export const REVIEW = { ...BASE, format: 'app', appId: 'one' };
export const code = (/** @type {string} */ v) => `<p>${v}</p>`;

/** A room whose author, in a turn that still runs, showed an app and a review of it. @param {any} [review] @param {any} [o]  room()’s */
export async function appRoom(review = { required: ['critic'] }, o = {}) {
  const s = room({ ...o, shown: false });
  const ok = (/** @type {any} */ r) => {
    assert.equal(r.ok, true, r.message);
    return r;
  };
  s.rt.sendMessage(s.t.id, { text: '@author build it' });
  await s.settle();
  ok(s.tools('author').show_app({ id: 'one', title: 'One', code: code('v1'), permissions: [] }));
  ok(s.tools('author').show_block({ block: { ...REVIEW, ...review } }));
  await s.settle();
  return {
    ...s,
    ok,
    app: async (/** @type {any} */ change) => ok(await s.tools('author').update_app({ id: 'one', ...change })),
    rev: () => s.item().revision ?? 1,
    kinds: () => s.store.items(s.t.id).map((/** @type {any} */ i) => i.block?.type ?? i.kind),
  };
}
