// What a queue costs an agent (#2417): the reviews of one block that wait for its author come in one turn, saying what has
// changed since each was written, and a turn lists what else waits.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../../server/adapters/guide.mjs';
import { waitingText } from '../../server/waiting-list.mjs';
import { TURN_INPUT } from '../../shared/limits.mjs';
import * as arrange from '../arrange.mjs';
import { draft } from '../review-answer-fixture.mjs';
import { reviewIn } from '../review-item.mjs';
import { sessionOf, setup, turnsOf, until } from './child-room.mjs';

/** @planner’s review block, and @planner held in a turn while what it gets waits. */
async function room() {
  const r = setup();
  const [mine, theirs] = ['planner', 'critic'].map((h) => sessionOf(r, h));
  assert.equal(r.rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  /** @type {() => void} */
  let go = () => {};
  let held = false;
  r.play.planner.push(async (/** @type {any} */ c) => {
    held = true;
    await new Promise((done) => {
      go = () => done(undefined);
    });
    c.text('Done.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => held, 'its turn');
  const item = () => reviewIn(r.rt, r.t.id, 'plan');
  return {
    ...r,
    mine,
    theirs,
    threads: () => item().block.threads,
    status: (/** @type {string} */ threadId, /** @type {string} */ status) => r.rt.act(r.t.id, item().id, '@status', { threadId, status }),
    update: (/** @type {any} */ block) => r.rt.toolsFor(mine.id).update_block({ block: { ...draft, ...block } }),
    /** Ends the held turn, and gives what each turn after it read, once none waits. */
    release: async () => {
      go();
      await until(() => !r.rt.delivery.waiting(mine.id).length && !r.rt.turns.has(mine.id), 'its queue to clear');
      return turnsOf(r, 'planner')
        .slice(1)
        .map((x) => formatMessage(x.m));
    },
  };
}

const review = (/** @type {any} */ s, /** @type {any} */ args) => s.rt.toolsFor(s.theirs.id).review_block({ blockId: 'plan', ...args });
const mention = (/** @type {any} */ s, /** @type {string} */ text, threadId = s.t.id) =>
  arrange.post(s.rt, threadId, { kind: 'agent', sessionId: s.theirs.id, personaId: s.theirs.personaId, handle: 'critic', text, status: 'done' });

test('#2417 reviews of one block that wait are one turn, whatever came between, each whole and in order', async () => {
  const s = await room();
  await review(s, { comments: [{ line: 1, text: 'Rename it.' }] });
  const { id } = mention(s, '@planner a question');
  s.rt.delivery.send({ sessionId: s.mine.id, threadId: s.t.id, source: 'mention', itemId: id, from: 'critic' });
  await review(s, { comments: [{ line: 4, text: 'Cut this.' }], verdict: 'request_changes' });
  const turns = await s.release();
  assert.equal(turns.filter((t) => /reviewed your block/.test(t)).length, 1, 'the two reviews, then the question');
  assert.ok(turns[0].indexOf('Rename it.') >= 0 && turns[0].indexOf('Rename it.') < turns[0].indexOf('Cut this.'));
  assert.equal(turns[0].split('Each comment is on the block now').length, 2, 'what to do is said once');
  assert.match(turns[1], /a question/);
});

test('#2417 a review written of an earlier revision says so, and a comment settled or answered since is marked', async () => {
  const s = await room();
  await review(s, {
    comments: [
      { line: 1, text: 'Rename it.' },
      { line: 4, text: 'Cut this.' },
      { line: 3, text: 'Why?' },
    ],
  });
  const [rename, cut] = s.threads();
  await s.update({ content: `${draft.content}\nMore.`, threads: [{ id: rename.id, status: 'resolved', comments: [{ text: 'Renamed.' }] }] });
  await s.status(cut.id, 'resolved');
  const text = (await s.release()).join('\n');
  assert.match(text, /written of revision 1, and the block is at revision 2 now/);
  assert.match(text, /Rename it\.[^\n]*\(you’ve addressed this since\)/);
  assert.match(text, /Cut this\.[^\n]*\(settled since\)/);
  assert.doesNotMatch(text, /Why\?[^\n]*since\)/);
});

test('#2417 a turn lists what else waits: who, what about and where, with the rest counted', async () => {
  const s = await room();
  const { threadId } = s.rt.startTopic(s.t.id, mention(s, 'Where the topic is.').id);
  for (let i = 1; i <= 10; i++) {
    const it = mention(s, `@planner question ${i} ${'and more '.repeat(40)}`, threadId);
    s.rt.delivery.send({ sessionId: s.mine.id, threadId, source: 'mention', itemId: it.id, from: 'critic' });
  }
  s.rt.delivery.send({ sessionId: s.mine.id, threadId: s.t.id, source: 'result', text: 'brisk-otter finished the task you gave it.', from: 'brisk-otter' });
  await review(s, { comments: [{ line: 1, text: 'Rename it.' }] });
  await review(s, { comments: [{ line: 4, text: 'Cut this.' }] });
  const text = waitingText(s.rt, s.rt.store.pending.session(s.mine.id));
  const lines = text.split('\n').filter((/** @type {string} */ l) => l.startsWith('- '));
  assert.match(text, /^\[Postbox\] 13 more messages wait for you/);
  assert.equal(lines.length, 9, 'eight, and what’s left');
  assert.match(lines[0], /^- critic, in the thread “[^”]+”: “planner question 1 and more/);
  assert.match(lines[0], /\[it_[^\]]+\]$/);
  assert.ok(lines[0].length < 260);
  assert.equal(lines[8], '- and 5 more');
  assert.doesNotMatch(text, /@/, 'a copy of it wakes no one');
  await s.release();
  assert.equal(waitingText(s.rt, s.rt.store.pending.session(s.mine.id)), '');
});

test('#2417 the person’s words aren’t in the list: until it’s read, they can still take a message back', async () => {
  const s = await room();
  s.rt.sendMessage(s.t.id, { text: '@planner a secret plan' });
  const text = waitingText(s.rt, s.rt.store.pending.session(s.mine.id));
  assert.match(text, /- the person, in the conversation: a message$/m);
  assert.doesNotMatch(text, /secret|it_/);
  // A thread is named after its first message.
  const it = s.rt.store.pending.items(s.t.id).find((/** @type {any} */ i) => /secret/.test(i.text ?? ''));
  const { threadId } = s.rt.startTopic(s.t.id, it.id);
  s.rt.sendMessage(threadId, { text: '@planner more' });
  const both = waitingText(s.rt, s.rt.store.pending.session(s.mine.id));
  assert.match(both, new RegExp(`- the person, in the thread ${threadId}: a message$`, 'm'));
  assert.doesNotMatch(both, /secret/);
  await s.release();
});

test('#2417 reviews that don’t fit in one turn take as many as they need, in order, with at least one in each', async () => {
  const s = await room();
  const comments = (/** @type {number} */ n, /** @type {number} */ size) =>
    Array.from({ length: 5 }, (_v, i) => ({ line: 1, text: `r${n}c${i} ${'x'.repeat(size)}` }));
  for (let n = 0; n < 8; n++) await review(s, { comments: comments(n, 1000) });
  const turns = (await s.release()).filter((t) => /reviewed your block/.test(t)).map((t) => t.split('\n\n[Postbox] What’s current')[0]);
  assert.ok(turns.length > 1 && turns.length < 8, `${turns.length} turns for 8`);
  for (const t of turns) assert.ok(t.split('[Postbox] Background')[0].length <= TURN_INPUT.entries, `${t.length} characters`);
  const order = [...turns.join('\n').matchAll(/^- line 1: r(\d)c0/gm)].map((m) => m[1]);
  assert.deepEqual(order, ['0', '1', '2', '3', '4', '5', '6', '7']);
});

test('#2417 reviews of one block that wait are one line in the list', async () => {
  const s = await room();
  for (const text of ['One', 'Two', 'Three']) await review(s, { comments: [{ line: 1, text }] });
  const text = waitingText(s.rt, s.rt.store.pending.session(s.mine.id));
  assert.match(text, /- critic, in the conversation: 3 reviews of “plan”, read together/);
  await s.release();
});
