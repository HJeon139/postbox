// An agent’s changes to its blocks and apps are made in the order it sent them, though one of a review waits for the
// disk (server/tool-order.mjs, #2217), and a host’s turn ends once the calls it sent before that are in.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { orderedTools } from '../server/tool-order.mjs';
import { rig, running, until } from './remote-turns-helpers.mjs';
import { appRoom, code } from './review-app-fixture.mjs';
import { room } from './review-required-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const onDisk = async () => new Store(tempDir('pb-tool-order-')).load();
const TEXT = 'One.\nTwo.';
const REVIEW = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: TEXT };

test('an update and then a withdrawal, or an outcome, sent at once: both are made, the last one last', async () => {
  const s = room({ store: await onDisk() });
  await s.you('comment', [{ line: 3, text: 'Why first?' }]);
  await s.done();
  const { content } = s.item().block;
  const said = await Promise.all([
    s.tools('author').update_block({ block: { ...REVIEW, content: `${content}\nMore.` } }),
    s.tools('author').update_block({ block: { id: 'plan', withdraw: 'Not needed.' } }),
  ]);
  assert.deepEqual(
    said.map((r) => r.ok),
    [true, true],
    JSON.stringify(said),
  );
  assert.deepEqual([s.item().revision, Boolean(s.item().closed)], [2, true]);
  await s.done();
  await s.store.close();
});

test('a Stop while an agent’s update is stored: the withdrawal it sent after that isn’t made either', async () => {
  const s = room({ store: await onDisk() });
  await s.you('comment', [{ line: 3, text: 'Why first?' }]);
  await s.settle();
  s.rt.sendMessage(s.t.id, { text: '@author go on' });
  await s.settle();
  const author = s.tools('author');
  const calls = [
    author.update_block({ block: { id: 'plan', threads: [{ id: 'you-1-1', status: 'resolved' }] } }),
    author.update_block({ block: { id: 'plan', withdraw: 'Not needed.' } }),
    author.show_block({ block: { id: 'new', type: 'card', version: 1, fallback: 'New', body: 'New.' } }),
  ];
  s.rt.stop(s.se('author').id, { by: 'you' });
  assert.deepEqual(
    (await Promise.all(calls)).map((r) => [r.ok, r.message]),
    calls.map(() => [false, 'Nothing was changed: the person stopped this turn.']),
  );
  assert.deepEqual([s.item().closed, s.item().block.threads[0].status], [undefined, 'open']);
  await s.done();
  await s.store.close();
});

test('new code of an app under review and then its retirement, sent at once: it’s retired, on its new version', async () => {
  const s = await appRoom({ required: ['critic'] }, { store: await onDisk() });
  await s.end('author');
  s.ok(await s.review('critic', 'comment', [{ anchor: 'title', text: 'Why?' }]));
  const author = () => s.tools('author');
  const [changed, again, retired] = await Promise.all([
    author().update_app({ id: 'one', code: code('v2') }),
    author().update_app({ id: 'one', code: code('v3') }),
    author().retire_app({ id: 'one', reason: 'Done with it.' }),
  ]);
  assert.deepEqual([changed.ok, again.ok, retired.ok], [true, true, true]);
  const app = s.store.pending.app('one');
  assert.deepEqual([app.current, app.versions.at(-1).code, app.retired?.reason], [3, code('v3'), 'Done with it.']);
  await s.done();
  await s.store.close();
});

test('a call that fails lets the next go, one agent’s wait for no other’s, and with none under way a call answers at once', async () => {
  const apps = {};
  /** @type {string[]} */
  const made = [];
  /** @type {() => void} */
  let fail = () => {};
  const tools = (/** @type {string} */ id) =>
    orderedTools(apps, id, {
      show_block: () => made.push(`${id} shows`),
      update_block: () => new Promise((_ok, no) => (fail = () => no(new Error('disk')))),
      review_block: () => made.push(`${id} reviews`),
      show_app: () => {},
      update_app: () => {},
      retire_app: () => {},
    });
  assert.equal(tools('a').show_block(), 1);
  const first = tools('a').update_block();
  const second = tools('a').show_block();
  assert.equal(tools('b').show_block(), 2);
  assert.deepEqual(made, ['a shows', 'b shows']);
  fail();
  await assert.rejects(first, /disk/);
  await second;
  assert.deepEqual(made, ['a shows', 'b shows', 'a shows']);
  await new Promise((ok) => setImmediate(ok));
  assert.equal(tools('a').show_block(), 4, 'at once again');
});

test('a host’s turn that ends right after its update of a review still rings the person the review waits on', async () => {
  const store = await onDisk();
  const r = rig({ store });
  const turn = await running(r);
  const item = () => store.pending.items(r.t.id).find((/** @type {any} */ i) => i.block?.id === 'plan');
  const answered = (/** @type {string} */ id) =>
    until(() => r.d.received.some((/** @type {any} */ m) => m.id === id && m.type === 'reply'), `the reply to ${id}`);
  await answered(r.d.tool(turn, 'show_block', { block: REVIEW }));
  await r.rt.act(r.t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 1, text: 'Why?' }] }, 1);
  store.emit('item.patch', { threadId: r.t.id, id: item().id, patch: { answer: { ...item().answer, read: true } } });
  await store.flush();
  const call = r.d.tool(turn, 'update_block', { block: { ...REVIEW, content: `${TEXT}\nThree.` } });
  r.d.end(turn);
  await answered(call);
  await until(() => r.notes.length > 0, 'the turn’s end to be noticed');
  assert.equal(item().revision, 2);
  const rang = r.notes.filter((/** @type {any} */ n) => JSON.stringify(n).includes('blocking'));
  assert.equal(rang.length, 1, JSON.stringify(r.notes));
  assert.match(JSON.stringify(rang[0]), /needs you/);
  await store.close();
});
