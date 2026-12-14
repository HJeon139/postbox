// Only changed content asks about a review again (the owner, 12 December 2026: “Yes, only changes”;
// designs/review-experience.md, “What a review offers”): every state of a review against every update its author makes.
// Anything else is written in place: no revision, no verdict cleared, nothing opened, nobody asked but a reviewer whose
// comment an open review addresses.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERSON } from '../shared/review-comments.mjs';
import { standing } from '../shared/review-states.mjs';
import { setup, V1 } from './review-rereview-fixture.mjs';

/** How the review got to each state, from waiting, with @perf’s approval on it. @type {Record<string, (s: any) => void>} */
const STATES = {
  waiting: () => {},
  answered: (s) => s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] }),
  dismissed: (s) => s.rt.act(s.t.id, s.item().id, 'dismiss', {}),
  withdrawn: async (s) => {
    await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] });
    s.withdrawn = true;
  },
};
const threads = (/** @type {any} */ s, /** @type {(t: any, i: number) => any} */ change) => ({ threads: s.item().block.threads.map(change) });
/** The updates: what each sends, and what its reply names as written. @type {Record<string, { send: (s: any) => any, wrote: string | null }>} */
const UPDATES = {
  'sent back unchanged': { send: () => ({}), wrote: null },
  'a new title': { send: () => ({ title: 'plan-2.md' }), wrote: 'title' },
  'a reply': {
    send: (s) => threads(s, (t, i) => (i ? t : { ...t, comments: [...t.comments, { author: '@author', text: 'On it.' }] })),
    wrote: 'threads',
  },
  'a comment resolved': { send: (s) => threads(s, (t, i) => (i ? t : { ...t, status: 'resolved' })), wrote: 'threads' },
  'an addressed comment resolved again': { send: (s) => threads(s, (t, i) => (i ? { ...t, status: 'resolved' } : t)), wrote: null },
  'changed content': { send: () => ({ content: `${V1}\nMore.`, previous: V1 }), wrote: 'content' },
};

/** A review in a state: @critic’s first comment is open, its second addressed, and @perf approved. @param {string} state */
async function shown(state) {
  const s = /** @type {any} */ (setup());
  const review = (/** @type {any} */ who, /** @type {any} */ args) =>
    s.rt.toolsFor(who.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  assert.equal((await review(s.critic, { comments: [3, 4].map((line) => ({ line, text: `Why ${line}?` })) })).ok, true);
  await s.settle();
  await s.update(threads(s, (t, i) => (i ? { ...t, status: 'resolved' } : t)));
  assert.equal((await review(s.perf, { verdict: 'approve' })).ok, true);
  await s.settle();
  await STATES[state](s);
  await s.settle();
  if (s.withdrawn) assert.equal((await s.rt.toolsFor(s.author.id).update_block({ block: { id: 'plan', withdraw: 'Superseded.' } })).ok, true);
  await s.settle();
  return s;
}

for (const state of Object.keys(STATES))
  for (const [name, { send, wrote }] of Object.entries(UPDATES)) {
    const changes = name === 'changed content';
    test(`${state}, ${name}: ${changes ? 'the next revision, and everyone is asked' : 'no revision, and nothing is asked again'}`, async () => {
      const s = await shown(state);
      const was = structuredClone(s.item());
      const stands = [PERSON, s.perf.personaId].map((who) => standing(was, who));
      const moves = () => s.rt.store.items(s.t.id).filter((/** @type {any} */ i) => i.kind === 'stub').length;
      const before = { moves: moves(), asked: s.rereviews('critic').length, heard: s.heard.length };
      /** @type {any[]} */
      const asking = [];
      s.rt.bus.on('block.asking', (/** @type {any} */ e) => asking.push(e));
      const { message } = await s.update(send(s));
      await s.settle();
      const now = s.item();
      if (changes) {
        assert.equal(now.revision, (was.revision ?? 1) + 1);
        assert.deepEqual([now.answered, now.closed], [false, null]);
        assert.deepEqual(
          [PERSON, s.perf.personaId].map((who) => standing(now, who)),
          [null, null],
        );
        // A review that was closed asks again for what was addressed meanwhile too; open, it had.
        assert.equal(s.rereviews('critic').length, before.asked + (was.closed ? 1 : 0));
        assert.match(message, /^Updated block plan/);
        return;
      }
      assert.deepEqual([now.revision ?? 1, now.answered, now.closed, now.answer], [was.revision ?? 1, was.answered, was.closed, was.answer]);
      assert.deepEqual(
        [PERSON, s.perf.personaId].map((who) => standing(now, who)),
        stands,
      );
      assert.deepEqual([moves(), asking.length], [before.moves, 0], 'it stays where it is, and needs no one');
      // Only an open review asks the reviewer whose comment it addresses, and no one else hears of any.
      const asks = name === 'a comment resolved' && !was.closed ? 1 : 0;
      assert.equal(s.rereviews('critic').length, before.asked + asks);
      assert.equal(s.heard.length, before.heard + asks);
      if (name === 'a comment resolved') assert.equal(now.block.threads[0].status, 'addressed');
      assert.match(message, wrote ? new RegExp(`^Updated the ${wrote} of plan`) : /^Nothing in plan changed/);
      assert.equal(/critic is asked to re-review now/.test(message), asks === 1, 'and the reply says who is asked');
      if (state === 'waiting') return assert.match(message, /waits on the person\. Every verdict on it stands/);
      assert.match(message, state === 'answered' ? /it’s accepted: the person approved revision 1\. Every verdict on it stands/ : /still closed/);
      if (state === 'dismissed') assert.match(message, /the person dismissed it/);
      if (state === 'withdrawn') assert.match(message, /you withdrew it/);
      assert.match(message, /only a real change to its content/i);
    });
  }

test('a comment addressed while the review was closed, or before, asks its reviewer once changed content opens it', async () => {
  const s = await shown('dismissed');
  const asked = s.rereviews('critic').length;
  await s.update(threads(s, (t) => ({ ...t, status: 'resolved' })));
  await s.settle();
  assert.equal(s.rereviews('critic').length, asked, 'closed, it asks no one');
  await s.update({ content: `${V1}\nMore.`, previous: V1 });
  await s.settle();
  assert.equal(s.rereviews('critic').length, asked + 1);
  await s.update({ content: `${V1}\nMore still.`, previous: `${V1}\nMore.` });
  await s.settle();
  assert.equal(s.rereviews('critic').length, asked + 1, 'and once: the next revision leaves its text as it was');
});

test('what the agent reported under an answer stays through each update that changes no content, and on a withdrawn review', async () => {
  const s = await shown('answered');
  const tools = s.rt.toolsFor(s.author.id);
  assert.equal((await tools.update_block({ block: { id: 'plan', outcome: 'Filed as #12.' } })).ok, true);
  assert.match((await s.update({})).message, /^Nothing in plan changed/);
  await s.update({ title: 'plan-2.md' });
  assert.equal(s.item().block.outcome, 'Filed as #12.');
  assert.equal((await tools.update_block({ block: { id: 'plan', withdraw: 'Done.' } })).ok, true);
  assert.match((await s.update({ title: 'plan-2.md' })).message, /^Nothing in plan changed/);
  await s.update({ title: 'plan-3.md' });
  assert.equal(s.item().block.outcome, 'Filed as #12.');
  await s.settle();
});

test('an answer from before its comments were kept as threads makes them once, on a closed review too', async () => {
  for (const closed of [false, true]) {
    const s = /** @type {any} */ (setup());
    await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'comment', comments: [{ line: 3, text: 'Old words.' }] });
    await s.settle();
    const { threads: _t, ...block } = s.item().block;
    // As it was stored then: its comments name no thread.
    const answer = { ...s.item().answer, values: { verdict: 'comment', comments: [{ line: 3, text: 'Old words.' }] } };
    s.rt.threads.patchItem(s.t.id, s.item().id, {
      block,
      answer,
      reviews: [],
      ...(closed ? { closed: { by: 'agent', handle: 'author', reason: 'x', at: 1 } } : {}),
    });
    for (const title of ['a', 'b', 'c']) await s.update({ title, threads: s.item().block.threads ?? [] });
    assert.deepEqual(
      s.item().block.threads.map((/** @type {any} */ t) => t.comments[0].text),
      ['Old words.'],
    );
    await s.settle();
  }
});
