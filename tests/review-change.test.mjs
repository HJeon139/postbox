// What happens to a change of a review while its comments are being stored (#2217, designs/review-cases.md, sheet 7): the
// review is dismissed, its agent is removed or stopped, its answer is read, or its file can’t be written or read.

import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { test } from 'node:test';
import { servedReview } from '../server/review-route.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { heldTurns, room as requiredRoom } from './review-required-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A room on disk whose review’s files answer to faults.open, called with each one’s path. @param {any} [faults] */
async function room(faults = {}) {
  const dir = tempDir('pb-review-change-');
  const open = async (/** @type {string} */ path, /** @type {any[]} */ ...rest) => {
    if (path.endsWith('.jsonl') && path.includes('reviews')) await faults.open?.(path);
    return /** @type {any} */ (fs).open(path, ...rest);
  };
  const store = await new Store(dir, { io: { ...fs, open } }).load();
  return { ...requiredRoom({ store }), dir, faults };
}
/** Does something once, as the next file of a review is opened. @param {any} s @param {() => any} act */
const meanwhile = (s, act) => {
  s.faults.open = async () => {
    delete s.faults.open;
    await act();
  };
};
const LINE = [{ line: 3, text: 'Why first?' }];
const fails = (/** @type {string} */ code) => () => Promise.reject(Object.assign(new Error('it failed'), { code }));

test('a review dismissed while a comment on it is stored takes none of it, and says why', async () => {
  const s = await room();
  meanwhile(s, () => s.rt.act(s.t.id, s.item().id, 'dismiss', {}));
  await assert.rejects(s.you('comment', LINE), { status: 409, message: /^You dismissed this review, so it takes no more comments/ });
  assert.deepEqual([s.item().closed.by, s.item().block.threads, s.item().review], ['person', undefined, undefined]);
  await s.done();
  await s.store.close();
});

test('an answer read while the author’s next change is stored stays read, and the change is in once', async () => {
  const s = await room();
  await s.you('comment', LINE);
  await s.settle();
  const answer = { ...s.item().answer, read: true };
  let times = 0;
  s.faults.open = () => {
    if (++times === 1) arrange.setItem(s.rt, s.t.id, s.item().id, { answer, reactions: [{ emoji: '👍', at: 1 }] });
  };
  arrange.setItem(s.rt, s.t.id, s.item().id, { answer });
  const r = await s.tools('critic').review_block({ blockId: 'plan', comments: [{ line: 5, text: 'Last of what?' }] });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual([s.item().answer.read, s.item().reactions.length], [true, 1]);
  assert.deepEqual(
    s.item().block.threads.map((/** @type {any} */ t) => t.comments.length),
    [1, 1],
  );
  await s.done();
  await s.store.close();
});

test('7.30 a Stop while the author’s update, or a reviewer’s review, is stored: nothing of it lands', async () => {
  const s = await room();
  assert.equal((await s.tools('critic').review_block({ blockId: 'plan', comments: LINE })).ok, true);
  await s.settle();
  const before = s.item();
  for (const [who, call] of /** @type {[string, (t: any) => any][]} */ ([
    ['author', (t) => t.update_block({ block: { id: 'plan', threads: [{ id: 'critic-1', status: 'resolved' }] } })],
    ['critic', (t) => t.review_block({ blockId: 'plan', comments: LINE })],
  ])) {
    if (!arrange.liveTurn(s.rt, s.se(who).id)) s.rt.sendMessage(s.t.id, { text: `@${who} go on` });
    await s.settle();
    const tools = s.tools(who);
    meanwhile(s, () => s.rt.stop(s.se(who).id, { by: 'you' }));
    const r = await call(tools);
    assert.deepEqual([r.ok, r.message], [false, 'Nothing was changed: the person stopped this turn.'], who);
    assert.deepEqual(s.item().block.threads, before.block.threads, who);
  }
  await s.done();
  await s.store.close();
});

test('7.31 the review’s agent removed while the person’s send is stored: the send is refused', async () => {
  const s = await room();
  meanwhile(s, () => s.rt.deleteSession(s.se('author').id));
  await assert.rejects(s.you('comment', LINE), { status: 409, message: /^That agent isn’t in this conversation any more/ });
  assert.equal(s.item().block.threads, undefined);
  await s.done();
  await s.store.close();
});

test('7.33 a review whose file can’t be read: each change says so, its agent can withdraw it, and the person dismiss it', async () => {
  for (const close of ['withdraw', 'dismiss']) {
    const s = await room();
    await s.you('comment', LINE);
    await s.done();
    await s.store.flush();
    const { id } = s.item();
    s.faults.open = fails('EACCES');
    await assert.rejects(s.rt.act(s.t.id, id, '@status', { threadId: 'you-1-1', status: 'resolved' }), (e) => {
      assert.equal(/** @type {any} */ (e).status, 503);
      assert.match(
        /** @type {Error} */ (e).message,
        /^Nothing was changed: Postbox couldn’t read this review’s comments \(EACCES\)\. Check its data folder, then try again\.$/,
      );
      return true;
    });
    const agents = await s.tools('author').update_block({ block: { id: 'plan', threads: [{ id: 'you-1-1', status: 'resolved' }] } });
    assert.match(agents.message, /^Nothing was changed: .*\(EACCES\).* show your text in a new review block with show_block/);
    const read = await s.tools('critic').read_message({ id });
    assert.match(read.message, /^Postbox couldn’t read this review’s comments \(EACCES\)/);
    // What the item has of it is still there, and closing it needs no more.
    assert.equal(s.store.item(s.t.id, id).review.first[0].said[0][1].text, 'Why first?');
    if (close === 'dismiss') await s.rt.act(s.t.id, id, 'dismiss', {});
    else assert.equal((await s.tools('author').update_block({ block: { id: 'plan', withdraw: 'Its comments can’t be read.' } })).ok, true);
    assert.ok(s.store.pending.item(s.t.id, id).closed, close);
    delete s.faults.open;
    await s.done();
    await s.store.close();
  }
});

test('7.22 one review’s file that can’t be written leaves the review beside it working', async () => {
  const s = await room();
  assert.equal(s.tools('author').show_block({ block: { ...s.item().block, id: 'other' } }).ok, true);
  const { id } = s.item();
  s.faults.open = (/** @type {string} */ path) => (path.includes(id) ? fails('ENOSPC')() : undefined);
  await assert.rejects(s.you('comment', LINE), /ENOSPC/);
  assert.equal((await s.tools('critic').review_block({ blockId: 'other', comments: LINE })).ok, true);
  delete s.faults.open;
  await s.you('comment', LINE);
  assert.equal(s.item().block.threads.length, 1);
  await s.done();
  await s.store.close();
});

test('7.21 a wake that fails once a review is stored: the review is kept, and its reviewer is told who didn’t hear it', async () => {
  const s = await room();
  const send = s.rt.delivery.send.bind(s.rt.delivery);
  s.rt.delivery.send = (/** @type {any[]} */ ...args) => {
    if (args[0].source === 'review') throw new Error('its inbox is full');
    return send(...args);
  };
  const r = await s.tools('critic').review_block({ blockId: 'plan', comments: LINE });
  assert.match(r.message, /^Added 1 comment to @author’s plan \(revision 1\)\. @author didn’t hear them: its inbox is full/);
  assert.equal(s.item().block.threads.length, 1);
  await s.done();
  await s.store.close();
});

test('a reviewer an update names that leaves while it’s stored: the update is refused, and the review isn’t left waiting on it', async () => {
  const s = await room();
  assert.equal((await s.tools('critic').review_block({ blockId: 'plan', comments: LINE })).ok, true);
  await s.done();
  const block = { ...s.item().block, threads: undefined, content: `${s.item().block.content}\nMore.`, required: ['perf'] };
  meanwhile(s, () => s.rt.deleteSession(s.se('perf').id));
  const r = await s.tools('author').update_block({ block });
  assert.deepEqual([r.ok, s.item().revision ?? 1, s.item().required], [false, 1, undefined]);
  assert.match(r.message, /required names “perf”, who isn’t in this conversation/);
  await s.done();
  await s.store.close();
});

test('two reviewers’ regions on an app never share a name, though the first is finished', async () => {
  const { appRoom, REVIEW } = await import('./review-app-fixture.mjs');
  const s = await appRoom({ required: ['critic', 'perf'] });
  await s.end('author');
  assert.equal(REVIEW.format, 'app');
  const at = (/** @type {number} */ x) => ({ anchor: 'region 1', text: 'Here.', region: { x, y: 10, w: 40, h: 30, width: 800, height: 600, version: 1 } });
  const say = (/** @type {string} */ who, /** @type {any} */ args) => s.tools(who).review_block({ blockId: 'plan', ...args });
  assert.equal((await say('critic', { comments: [at(10)] })).ok, true);
  assert.equal((await say('critic', { resolve: ['critic-1'] })).ok, true);
  const r = await say('perf', { comments: [at(500)] });
  assert.equal(r.ok, false);
  assert.match(r.message, /“region 1” is another comment’s region; give this one the next number/);
  assert.equal((await say('perf', { comments: [at(10)] })).ok, true, 'the same place is the same region');
  await s.done();
});

test('an app that changes while its closed review is opened on it: the review is on the code the app has', async () => {
  const { appRoom, code, REVIEW } = await import('./review-app-fixture.mjs');
  const { appCodeOf } = await import('../server/apps.mjs');
  /** @type {any} */
  const faults = {};
  const dir = tempDir('pb-review-change-app-');
  const open = async (/** @type {string} */ path, /** @type {any[]} */ ...rest) => {
    if (path.endsWith('.jsonl') && path.includes('reviews')) await faults.open?.();
    return /** @type {any} */ (fs).open(path, ...rest);
  };
  const s = await appRoom({ required: ['critic'] }, { store: await new Store(dir, { io: { ...fs, open } }).load() });
  await s.end('author');
  assert.equal((await s.review('critic', 'comment', [{ anchor: 'title', text: 'Why?' }])).ok, true);
  assert.equal((await s.tools('author').update_block({ block: { id: 'plan', withdraw: 'Later.' } })).ok, true);
  await s.app({ code: code('v2') });
  let done = /** @type {any} */ (null);
  meanwhile({ faults }, () => {
    // Not through the agent’s tools, which would wait their turn: another way an app’s code changes.
    const { updateApp } = s.rt.apps;
    done = updateApp.call(
      s.rt.apps,
      s.se('author').id,
      null,
      () => s.t.id,
      () => {},
      { id: 'one', code: code('v3') },
      {},
    );
  });
  const { required: _r, ...block } = /** @type {any} */ (REVIEW);
  const r = await s.tools('author').update_block({ block });
  await done;
  assert.equal(r.ok, true, r.message);
  assert.equal(s.item().appCode, appCodeOf(s.rt.apps, 'one'));
  await s.done();
  await s.store.close();
});

test('7.50 the first revision of a review whose comments have all finished: each is still about the text it was on, and says that went', async () => {
  // As an older Postbox kept it, before the pass has reached it.
  const s = await room();
  const threads = [{ id: 'critic-1', status: 'resolved', line: 3, comments: [{ author: '@critic', text: 'Why index first?' }] }];
  const was = s.store.item(s.t.id, s.item().id);
  arrange.setItem(s.rt, s.t.id, was.id, { block: { ...was.block, threads } });
  const content = was.block.content.replace('We index first.', 'We do nothing first.');
  const r = await s
    .tools('author')
    .update_block({ block: { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content } });
  assert.equal(r.ok, true, r.message);
  const gone = { line: 3, outdated: { revision: 1, row: 2, excerpt: '# Plan\n\nWe index first.\nThen we cache.\nLast line.' } };
  const now = () => s.item().block.threads.map((/** @type {any} */ { status, line, outdated }) => ({ status, line, outdated }));
  assert.deepEqual(now(), [{ status: 'resolved', ...gone }]);
  await s.rt.act(s.t.id, was.id, '@status', { threadId: 'critic-1', status: 'open' });
  assert.deepEqual(now(), [{ status: 'open', ...gone }], 'opened again');
  await s.done();
  await s.store.close();
});

test('3a.36a one person’s approval leaves another’s comment that was resolved, then opened again by them', async () => {
  const s = await room();
  const bob = (/** @type {string} */ status) => s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'you-1-1', status }, 1, { id: 'bob', keep() {} });
  const answer = (/** @type {string} */ text) =>
    s.tools('author').update_block({ block: { id: 'plan', threads: [{ id: 'you-1-1', status: 'resolved', comments: [{ text }] }] } });
  await s.you('request_changes', LINE, { person: 'bob' });
  assert.equal((await answer('Done.')).ok, true);
  await bob('resolved');
  assert.equal((await s.tools('critic').review_block({ blockId: 'plan', comments: [{ line: 5, text: 'Last of what?' }] })).ok, true);
  await bob('open');
  // Its author hears of it first: until then it can’t answer what it hasn’t read.
  await s.done();
  s.rt.sendMessage(s.t.id, { text: '@author go on' });
  await s.settle();
  assert.equal((await answer('Done again.')).ok, true);
  await s.you('approve', [], { person: 'ann' });
  assert.equal(s.item().block.threads.find((/** @type {any} */ t) => t.id === 'you-1-1').status, 'addressed');
  await s.done();
  await s.store.close();
});

test('a comment the person opened again and then resolved, before its author heard: the first is past at the next review, though that names neither', async () => {
  const s = await room();
  const set = (/** @type {string} */ status) => s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'critic-1', status });
  const review = (/** @type {string} */ who, /** @type {any} */ args) => s.tools(who).review_block({ blockId: 'plan', ...args });
  assert.equal((await review('critic', { comments: LINE })).ok, true);
  assert.equal((await review('critic', { resolve: ['critic-1'] })).ok, true);
  await set('open');
  await set('resolved');
  assert.equal((await review('perf', { comments: [{ line: 5, text: 'Last of what?' }] })).ok, true);
  const notices = s.rt.delivery.ungiven(s.se('author').id).filter((/** @type {any} */ e) => e.source === 'notice');
  assert.deepEqual(
    notices.map((/** @type {any} */ e) => [e.about.status, e.about.past ?? false]),
    [
      ['open', true],
      ['resolved', false],
    ],
  );
  await s.done();
  await s.store.close();
});

test('#2217 a journal damaged since its last change: whoever reads the review whole is told how much is lost', async () => {
  const s = await room();
  for (const text of ['One.', 'Two.', 'Three.'])
    assert.equal((await s.tools('critic').review_block({ blockId: 'plan', comments: [{ line: 3, text }] })).ok, true);
  await s.store.flush();
  const { id } = s.item();
  await s.done();
  await s.store.close();
  const path = `${s.dir}/reviews/${s.t.id}/${id}.jsonl`;
  await fs.writeFile(path, (await fs.readFile(path, 'utf8')).replace('Two.', 'Tow.'));
  const store = await new Store(s.dir).load();
  const { rt: now } = heldTurns(store);
  const critic = arrange.agentIn(now, s.t.id, 'critic');
  const { message } = await now.toolsFor(critic.id).read_message({ id });
  assert.match(message, /Three\.\n\n1 entry of its comments couldn’t be read: their file was damaged or cut short\.$/);
  assert.equal((await servedReview(now, s.t.id, id))?.lost, 1);
  await store.close();
});
