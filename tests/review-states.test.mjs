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
    send: async (/** @type {string} */ verdict, /** @type {any[]} */ comments) => {
      try {
        await s.rt.act(s.t.id, s.item().id, 'submit', { verdict, comments });
        return true;
      } catch (e) {
        assert.equal(/** @type {any} */ (e).status, 422);
        return false;
      }
    },
  }),
  'a reviewer': (/** @type {any} */ s) => ({
    who: s.critic.personaId,
    send: async (/** @type {string} */ verdict, /** @type {any[]} */ comments) =>
      (await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict, comments })).ok,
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
/** A reviewer’s comment, sent with a word of it, is an open thread of its own, which says what to change. */
const asks = (/** @type {string} */ name, /** @type {[string, any[]][]} */ by) => name === 'a reviewer' && by.some(([, comments]) => comments.length > 0);
/** What each send does in each state: what stands after it and the verdict its author hears, or null when it’s refused. */
const SENDS = (/** @type {string | null} */ stands, /** @type {boolean} */ asked) => [
  { send: ['comment', WORDS], after: stands, heard: 'comment' },
  { send: ['comment', []], after: null },
  { send: ['approve', []], after: stands === 'approve' ? null : 'approve', heard: 'approve' },
  { send: ['approve', WORDS], after: 'approve', heard: stands === 'approve' ? 'comment' : 'approve' },
  { send: ['request_changes', []], ...(asked && stands !== 'request_changes' ? { after: 'request_changes', heard: 'request_changes' } : { after: null }) },
  { send: ['request_changes', WORDS], after: 'request_changes', heard: stands === 'request_changes' ? 'comment' : 'request_changes' },
];

for (const [name, sender] of Object.entries(SENDERS))
  for (const [state, { by, stands }] of Object.entries(STATES))
    for (const { send, after, heard } of SENDS(stands, asks(name, by))) {
      const [verdict, comments] = /** @type {[string, any[]]} */ (send);
      const refused = heard === undefined || (verdict === 'approve' && !comments.length && stands === 'approve');
      test(`${name}, ${state}: ${verdict}${comments.length ? ' with words' : ' alone'} ${refused ? 'is refused and wakes no one' : `is sent, and ${after ?? 'no verdict'} stands`}`, async () => {
        const s = setup();
        const { who, send: go } = sender(s);
        for (const [v, c] of by) {
          assert.equal(await go(v, c), true);
          await s.settle();
        }
        assert.equal(standing(s.item(), who), stands);
        const events = () => s.heard.filter((h) => h.handle === 'author' && h.message.event);
        const was = { heard: events().length, reviews: s.item().reviews?.length ?? 0, threads: s.item().block.threads?.length ?? 0 };
        assert.equal(await go(verdict, comments), !refused);
        await s.settle();
        assert.equal(standing(s.item(), who), refused ? stands : after);
        assert.equal(events().length, was.heard + (refused ? 0 : 1));
        if (refused) assert.deepEqual([s.item().reviews?.length ?? 0, s.item().block.threads?.length ?? 0], [was.reviews, was.threads]);
        else assert.equal(events().at(-1)?.message.event.values.verdict, heard);
      });
    }

test('what stands is each one’s own, and on the revision it was said of: a new one waits again', async () => {
  const s = setup();
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] });
  assert.equal((await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: WORDS })).ok, true);
  await s.settle();
  assert.deepEqual(
    [PERSON, s.critic.personaId, s.perf.personaId].map((who) => standing(s.item(), who)),
    ['approve', 'request_changes', null],
  );
  await s.update({ content: `${V1}\nMore.`, previous: V1 });
  assert.deepEqual(
    [PERSON, s.critic.personaId].map((who) => standing(s.item(), who)),
    [null, null],
  );
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] });
  assert.equal(standing(s.item(), PERSON), 'approve');
  await s.settle();
  // Closed, nothing stands: a later update asks everyone again.
  await s.rt.act(s.t.id, s.item().id, 'dismiss', {});
  assert.equal(standing(s.item(), PERSON), null);
  await s.settle();
});

test('a verdict answered before the person’s were kept beside the reviewers’ still stands', async () => {
  const s = setup();
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] });
  await s.settle();
  s.rt.threads.patchItem(s.t.id, s.item().id, { reviews: [] });
  assert.equal(standing(s.item(), PERSON), 'approve');
});

test('a reviewer’s approval that stands is taken again when it resolves comments of its own', async () => {
  const s = setup();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  assert.equal((await critic({ verdict: 'approve', comments: WORDS })).ok, true);
  await s.settle();
  await s.update({ threads: s.item().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) });
  await s.settle();
  assert.equal(s.item().block.threads[0].status, 'addressed');
  assert.equal((await critic({ verdict: 'approve' })).ok, true);
  assert.equal(s.item().block.threads[0].status, 'resolved');
  await s.settle();
  const { values } = s.heard.filter((h) => h.handle === 'author' && h.message.event).at(-1)?.message.event ?? {};
  assert.deepEqual([values.verdict, values.resolved], ['approve', [s.item().block.threads[0].id]], 'and its author hears an approval');
  assert.equal((await critic({ verdict: 'approve' })).ok, false, 'and not once it has none to resolve');
});

test('a reviewer’s Request changes without words is taken while a comment of its own is open, on a new revision too, and else asks for one', async () => {
  const s = setup();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  // Another’s comment says nothing of what this one wants.
  assert.equal((await s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', comments: WORDS })).ok, true);
  const none = await critic({ verdict: 'request_changes' });
  assert.equal(none.ok, false);
  assert.match(none.message, /comment that says what to change/);
  assert.doesNotMatch(none.message, /Nothing new/);
  assert.equal((await critic({ verdict: 'request_changes', comments: [{ line: 4, text: 'Say how.' }] })).ok, true);
  await s.settle();
  // Revised, with its comment left open.
  await s.update({ content: `${V1}\nMore.`, previous: V1 });
  await s.settle();
  assert.equal(standing(s.item(), s.critic.personaId), null);
  assert.equal((await critic({ verdict: 'request_changes' })).ok, true);
  assert.equal(standing(s.item(), s.critic.personaId), 'request_changes');
  await s.settle();
  // Addressed, it waits on this reviewer, and says nothing to the author.
  await s.update({
    content: `${V1}\nMore still.`,
    previous: `${V1}\nMore.`,
    threads: s.item().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })),
  });
  await s.settle();
  assert.equal((await critic({ verdict: 'request_changes' })).ok, false);
});

test('a thread named in both resolve and reopen is refused, and named', async () => {
  const s = setup();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  assert.equal((await critic({ comments: WORDS })).ok, true);
  await s.settle();
  const { id } = s.item().block.threads[0];
  const was = s.heard.length;
  const r = await critic({ resolve: [id], reopen: [id] });
  assert.equal(r.ok, false);
  assert.match(r.message, new RegExp(id));
  await s.settle();
  assert.equal(s.heard.length, was);
});

test('a review whose agent was removed takes no comment or verdict, and is still dismissed', async () => {
  const s = setup();
  s.rt.threads.patchItem(s.t.id, s.item().id, { deletedAgent: true });
  for (const comments of [[], WORDS])
    await assert.rejects(async () => s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments }), /isn’t in this conversation any more/);
  assert.equal(s.item().answered, false);
  await s.rt.act(s.t.id, s.item().id, 'dismiss', {});
  assert.equal(s.item().closed.by, 'person');
  await s.settle();
});

test('2a.15 what changes nothing already: a repeated resolve or reopen, an unchanged correction, and anything on a closed review', async () => {
  const s = setup();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  const act = (/** @type {string} */ action, /** @type {any} */ values) => s.rt.act(s.t.id, s.item().id, action, values);
  assert.equal((await critic({ comments: WORDS })).ok, true);
  await act('submit', { verdict: 'comment', comments: [{ line: 4, text: 'And then?' }] });
  await s.settle();
  const [theirs, mine] = s.item().block.threads.map((/** @type {any} */ t) => t.id);
  const heard = () => s.heard.length;
  // The person’s.
  await act('@status', { threadId: theirs, status: 'resolved' });
  const notices = () => s.rt.delivery.inbox(s.item().sessionId).length;
  let was = [heard(), notices()];
  await act('@status', { threadId: theirs, status: 'resolved' });
  assert.equal((await act('@correct', { threadId: mine, text: 'And then?' })).unchanged, true);
  await s.settle();
  assert.deepEqual([heard(), notices()], was);
  // A reviewer’s.
  was = [heard(), notices()];
  for (const args of [{ resolve: [theirs] }, { verdict: 'comment', resolve: [theirs] }]) assert.equal((await critic(args)).ok, false);
  assert.equal((await critic({ reopen: [theirs] })).ok, true);
  await s.settle();
  was = [heard(), notices()];
  assert.equal((await critic({ reopen: [theirs] })).ok, false);
  assert.deepEqual([heard(), notices()], was);
  // The author’s: addressed again, it asks the reviewer once. The review waits, so this is written in place.
  const asked = () => s.rereviews('critic').length;
  const address = () => s.update({ threads: s.item().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })), title: `plan ${asked()}` });
  s.rt.threads.patchItem(s.t.id, s.item().id, { answered: false, answer: null });
  await address();
  await s.settle();
  assert.equal(asked(), 1);
  await address();
  await s.settle();
  assert.equal(asked(), 1);
  // Closed.
  await act('dismiss', {});
  await s.settle();
  await assert.rejects(async () => act('dismiss', {}), /dismissed this review/);
  await assert.rejects(async () => act('@status', { threadId: mine, status: 'resolved' }), /is closed/);
  const r = await s.rt.toolsFor(s.author.id).update_block({ block: { id: 'plan', withdraw: 'Done.' } });
  assert.match(r.message, /already closed/);
  assert.equal((await critic({ verdict: 'approve' })).ok, false);
});
