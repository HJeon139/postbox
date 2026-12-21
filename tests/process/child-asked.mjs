// A temporary agent asked to review while its first turn runs, for the tests of one whose turn fails (#2548).

import assert from 'node:assert/strict';
import { childSession, sessionOf, setup, start, turnsOf, until } from './child-room.mjs';

/**
 * A child asked to review while its first turn runs, a turn that then ends with `end`. @param {(c: any) => Promise<void>} end
 */
export function asked(end) {
  const r = setup();
  let go = () => {};
  r.play.child.push(async (c) => {
    await new Promise((done) => {
      go = () => done(undefined);
    });
    await end(c);
  });
  start(r);
  /** @type {string[]} the blocking notices of a failed reply the person was given */
  const alerts = [];
  r.store.subscribe((/** @type {any} */ ev) => ev.type === 'notify' && / reply failed$/.test(ev.data.title) && alerts.push(ev.data.title));
  return {
    r,
    alerts,
    /** Its parent asks for the review in its conversation, or in the thread `where` gives. @param {(r: any) => string} [where] */
    async review(where = (/** @type {any} */ x) => x.t.id) {
      await until(() => turnsOf(r, 'child').length && !r.rt.turns.has(sessionOf(r, 'planner').id), 'the child at work, its parent’s turn over');
      r.play.planner.push(async (c) => {
        const block = { id: 'rev-1', type: 'review', version: 1, fallback: 'Review it', format: 'markdown', content: '# Plan', required: [r.child().handle] };
        const shown = c.tools.show_block({ block });
        assert.equal(shown.ok, true, JSON.stringify(shown));
        c.text('Asked for a review.');
      });
      r.rt.sendMessage(where(r), { text: '@planner ask for a review' });
      await until(() => r.rt.delivery.waiting(childSession(r).id).some((/** @type {any} */ e) => e.source === 'rereview'), 'the ask to review');
      go();
    },
  };
}
