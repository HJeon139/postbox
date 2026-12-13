// What a review takes, by what already stands on it (#2217, designs/review-experience.md, “What a review offers”): every
// state of a reviewer, the person included, against every send, on the server. A send that changes nothing is refused
// and wakes no one, and words never replace a verdict.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERSON } from '../shared/review-comments.mjs';
import { standing } from '../shared/review-states.mjs';
import { setup, V1 } from './review-rereview-fixture.mjs';

const WORDS = [{ line: 3, text: 'Why first?' }];
/** Who sends, how they do it, and who they are to standing(). */
const SENDERS = {
  'the person': (/** @type {any} */ s) => ({
    who: PERSON,
    send: (/** @type {string} */ verdict, /** @type {any[]} */ comments) => {
      try {
        s.rt.act(s.t.id, s.item().id, 'submit', { verdict, comments });
        return true;
      } catch (e) {
        assert.equal(/** @type {any} */ (e).status, 422);
        return false;
      }
    },
  }),
  'a reviewer': (/** @type {any} */ s) => ({
    who: 'critic',
    send: (/** @type {string} */ verdict, /** @type {any[]} */ comments) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict, comments }).ok,
  }),
};
/** How each state is reached, and what stands in it. @type {Record<string, { by: [string, any[]][], stands: string | null }>} */
const STATES = {
  Waiting: { by: [], stands: null },
  Commented: { by: [['comment', WORDS]], stands: null },
  Approved: { by: [['approve', []]], stands: 'approve' },
  'Changes requested': { by: [['request_changes', WORDS]], stands: 'request_changes' },
  'Approved, and then a comment': {
    by: [
      ['approve', []],
      ['comment', WORDS],
    ],
    stands: 'approve',
  },
};
/** What each send does in each state: what stands after it and the verdict its author hears, or null when it’s refused. */
const SENDS = (/** @type {string | null} */ stands) => [
  { send: ['comment', WORDS], after: stands, heard: 'comment' },
  { send: ['comment', []], after: null },
  { send: ['approve', []], after: stands === 'approve' ? null : 'approve', heard: 'approve' },
  { send: ['approve', WORDS], after: 'approve', heard: stands === 'approve' ? 'comment' : 'approve' },
  { send: ['request_changes', []], after: null },
  { send: ['request_changes', WORDS], after: 'request_changes', heard: stands === 'request_changes' ? 'comment' : 'request_changes' },
];

for (const [name, sender] of Object.entries(SENDERS))
  for (const [state, { by, stands }] of Object.entries(STATES))
    for (const { send, after, heard } of SENDS(stands)) {
      const [verdict, comments] = /** @type {[string, any[]]} */ (send);
      const refused = heard === undefined || (verdict === 'approve' && !comments.length && stands === 'approve');
      test(`${name}, ${state}: ${verdict}${comments.length ? ' with words' : ' alone'} ${refused ? 'is refused and wakes no one' : `is sent, and ${after ?? 'no verdict'} stands`}`, async () => {
        const s = setup();
        const { who, send: go } = sender(s);
        for (const [v, c] of by) {
          assert.equal(go(v, c), true);
          await s.settle();
        }
        assert.equal(standing(s.item(), who), stands);
        const events = () => s.heard.filter((h) => h.handle === 'author' && h.message.event);
        const was = { heard: events().length, reviews: s.item().reviews?.length ?? 0, threads: s.item().block.threads?.length ?? 0 };
        assert.equal(go(verdict, comments), !refused);
        await s.settle();
        assert.equal(standing(s.item(), who), refused ? stands : after);
        assert.equal(events().length, was.heard + (refused ? 0 : 1));
        if (refused) assert.deepEqual([s.item().reviews?.length ?? 0, s.item().block.threads?.length ?? 0], [was.reviews, was.threads]);
        else assert.equal(events().at(-1)?.message.event.values.verdict, heard);
      });
    }

test('what stands is each one’s own, and on the revision it was said of: a new one waits again', async () => {
  const s = setup();
  s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] });
  assert.equal(s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: WORDS }).ok, true);
  await s.settle();
  assert.deepEqual(
    [PERSON, 'critic', 'perf'].map((who) => standing(s.item(), who)),
    ['approve', 'request_changes', null],
  );
  s.update({ content: `${V1}\nMore.`, previous: V1 });
  assert.deepEqual(
    [PERSON, 'critic'].map((who) => standing(s.item(), who)),
    [null, null],
  );
  s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] });
  assert.equal(standing(s.item(), PERSON), 'approve');
  await s.settle();
  // Closed, nothing stands: a later update asks everyone again.
  s.rt.act(s.t.id, s.item().id, 'dismiss', {});
  assert.equal(standing(s.item(), PERSON), null);
  await s.settle();
});

test('a verdict answered before the person’s were kept beside the reviewers’ still stands', async () => {
  const s = setup();
  s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] });
  await s.settle();
  s.rt.threads.patchItem(s.t.id, s.item().id, { reviews: [] });
  assert.equal(standing(s.item(), PERSON), 'approve');
});

test('a reviewer’s approval that stands is taken again when it resolves comments of its own', async () => {
  const s = setup();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', ...args });
  assert.equal(critic({ verdict: 'approve', comments: WORDS }).ok, true);
  await s.settle();
  s.update({ threads: s.item().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) });
  await s.settle();
  assert.equal(s.item().block.threads[0].status, 'addressed');
  assert.equal(critic({ verdict: 'approve' }).ok, true);
  assert.equal(s.item().block.threads[0].status, 'resolved');
  await s.settle();
  assert.equal(critic({ verdict: 'approve' }).ok, false, 'and not once it has none to resolve');
});

test('a thread named in both resolve and reopen is refused, and named', async () => {
  const s = setup();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', ...args });
  assert.equal(critic({ comments: WORDS }).ok, true);
  await s.settle();
  const { id } = s.item().block.threads[0];
  const was = s.heard.length;
  const r = critic({ resolve: [id], reopen: [id] });
  assert.equal(r.ok, false);
  assert.match(r.message, new RegExp(id));
  await s.settle();
  assert.equal(s.heard.length, was);
});
