// update_block { id, threads }: an author’s changes to its review’s comments with nothing else, in the call Postbox gets,
// and through a host (#2217, designs/architecture/review-updates.md, “The short form”; rows 6.14, 6.23 and 6.26 of
// designs/review-cases.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { queuedText } from '../server/remote/host/shim-harness.mjs';
import { hostUpdateRefusal, updateKind } from '../shared/block-updates.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import * as arrange from './arrange.mjs';
import { check } from './json-schema-subset.mjs';
import { rig, settled, starts, until } from './remote-turns-helpers.mjs';
import { reviewItem } from './review-item.mjs';
import { base } from './review-rereview-fixture.mjs';
import { on, room } from './review-updates-fixture.mjs';

const DONE = { id: 'a', status: 'resolved', comments: [{ text: 'Done.' }] };

test('6.23 { id, threads } alone does what the whole block with them does, and is never a revision', async () => {
  for (const before of [() => {}, (/** @type {any} */ s) => s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] }, 2)]) {
    const [short, whole] = [room([on('a'), on('b')]), room([on('a'), on('b')])];
    for (const s of [short, whole]) {
      before(s);
      await s.settle();
    }
    const entries = [DONE, { id: 'n', line: 4, comments: [{ text: 'Right?' }] }];
    assert.equal(await short.short(entries), await whole.send({ threads: entries }));
    assert.deepEqual(short.threads(), whole.threads());
    assert.deepEqual([short.item().revision, short.item().answered], [2, whole.item().answered]);
    await short.settle();
    assert.equal(short.rereviews('critic').length, 1, 'and whoever’s comment it addressed is asked');
    await whole.settle();
  }
});

test('6.23 with any other field it’s a whole block, and the refusal of one that isn’t whole says how to send threads alone', async () => {
  const s = room([on('a')]);
  for (const block of [
    { id: 'plan', type: 'review', version: 1, threads: [DONE] },
    { id: 'plan', threads: [DONE] },
  ])
    assert.equal(updateKind(block), 'threads');
  for (const block of [
    { id: 'plan', title: 'x', threads: [DONE] },
    { id: 'plan', type: 'review', title: 'x', threads: [DONE] },
  ]) {
    assert.equal(updateKind(block), 'block');
    for (const said of [await s.call(block), { ok: false, message: hostUpdateRefusal(block) }]) {
      assert.equal(said.ok, false);
      assert.match(said.message, /Send the whole block, or to change only its comments, \{ id, threads \} alone\.$/);
    }
  }
  assert.equal(s.thread('a').status, 'open');
});

test('6.23 threads alone on a block that isn’t this agent’s review says why not', async () => {
  const s = room([on('a')]);
  const table = { id: 'score-table', type: 'table', version: 1, fallback: 'x', columns: [{ id: 'n', label: 'N' }], rows: [] };
  assert.equal(s.rt.toolsFor(s.author.id).show_block({ block: table }).ok, true);
  assert.match((await s.call({ id: 'score-table', threads: [DONE] })).message, /^threads is for a review; score-table is a table\.$/);
  assert.match((await s.call({ id: 'nope', threads: [DONE] })).message, /There’s no block with id nope/);
  assert.equal((await s.rt.toolsFor(s.critic.id).update_block({ block: { id: 'plan', threads: [DONE] } })).ok, false, 'another agent’s review isn’t its own');
  assert.equal(s.thread('a').status, 'open');
  // Nor over an answer it hasn’t read, as for any update.
  arrange.setItem(s.rt, s.t.id, s.item().id, {
    answered: true,
    answer: { action: 'submit', values: { verdict: 'comment', comments: [] }, revision: 2, read: false },
  });
  assert.equal((await s.call({ id: 'plan', threads: [DONE] })).ok, false);
});

test('threads sent with an outcome or a withdrawal aren’t applied, and the answer says how to send them', async () => {
  const s = room([on('a')]);
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] }, 2);
  await s.settle();
  const apart = /Your threads weren’t applied: send them as \{ id, threads \}\./;
  assert.match((await s.call({ id: 'plan', outcome: 'Filed.', threads: [DONE] })).message, apart);
  assert.equal(s.item().block.outcome, 'Filed.');
  assert.match((await s.call({ id: 'plan', withdraw: 'Stale.', threads: [DONE] })).message, apart);
  assert.equal(s.thread('a').status, 'open');
});

/** A review of an app its author shows, and the app’s new code. @param {(s: any, tools: any) => void} [before]  what comes before that code */
async function ofApp(before = () => {}) {
  const s = room([]);
  const tools = s.rt.toolsFor(s.author.id);
  assert.equal(tools.show_app({ id: 'app-1', title: 'One', code: '<p>1</p>', permissions: [] }).ok, true);
  const { content: _c, ...rest } = /** @type {any} */ (base);
  const block = { ...rest, id: 'look', format: 'app', appId: 'app-1' };
  assert.equal(tools.show_block({ block }).ok, true);
  const look = () =>
    reviewItem(
      s.rt,
      s.t.id,
      s.rt.store.items(s.t.id).find((/** @type {any} */ i) => i.block?.id === 'look'),
    );
  assert.equal((await s.call({ id: 'look', threads: [{ id: 'n', anchor: 'title', comments: [{ text: 'Big enough?' }] }] })).ok, true);
  before({ ...s, look }, tools);
  assert.equal((await tools.update_app({ id: 'app-1', code: '<p>2</p>' })).ok, true);
  return { ...s, look, block };
}
const CHANGED = /The app has changed since revision 1: send the whole block to ask about it\./;

test('6.26 an open review is always on its app’s newest code, so threads alone say nothing of it, and make no revision', async () => {
  const s = await ofApp();
  assert.equal(s.look().revision, 2, 'the new code was its next revision');
  const said = await s.call({ id: 'look', threads: [{ id: 'n', status: 'resolved' }] });
  assert.doesNotMatch(said.message, /The app (has|may have) changed/);
  assert.deepEqual([s.look().revision, s.look().block.threads[0].status], [2, 'resolved']);
  await s.settle();
});

test('6.26 threads alone on a closed review whose app has new code say how to ask about it, and leave it closed', async () => {
  const s = await ofApp(async (_s, tools) => assert.equal((await tools.update_block({ block: { id: 'look', withdraw: 'Not yet.' } })).ok, true));
  assert.match((await s.call({ id: 'look', threads: [{ id: 'n', status: 'resolved' }] })).message, CHANGED);
  assert.deepEqual([s.look().revision ?? 1, Boolean(s.look().closed)], [1, true]);
  await s.settle();
});

test('6.26 a review in another conversation than its app isn’t revised with it, so threads alone there say so', async () => {
  const s = await ofApp();
  const far = s.rt.createThread({ projectId: 'p1', title: 'Far', personaIds: [s.author.personaId] });
  const [there] = s.rt.sessions.pendingIn(far.id);
  const tools = s.rt.toolsFor(there.id);
  assert.equal(tools.show_block({ block: { ...s.block, id: 'far' } }).ok, true);
  assert.equal((await s.rt.toolsFor(s.author.id).update_app({ id: 'app-1', code: '<p>3</p>' })).ok, true);
  assert.match((await tools.update_block({ block: { id: 'far', threads: [{ id: 'n', anchor: 'title', comments: [{ text: 'Hm.' }] }] } })).message, CHANGED);
  await s.settle();
});

test('6.26 a review from before its app’s code was recorded says it may have changed', async () => {
  const s = await ofApp();
  arrange.setItem(s.rt, s.t.id, s.look().id, { appCode: undefined });
  const said = await s.call({ id: 'look', threads: [{ id: 'n', status: 'resolved' }] });
  assert.match(said.message, /The app may have changed since revision 2: send the whole block to ask about it\./);
  assert.equal(s.look().revision, 2);
  await s.settle();
});

test('the tool’s schema takes the short form, a new comment in it, and a comment sent back whole', () => {
  const { block } = TOOL_DEFS.find((t) => t.name === 'update_block')?.inputSchema.properties ?? {};
  const at = { line: 2, col: 1, endLine: 2, endCol: 4, quote: 'Line' };
  for (const threads of [
    [DONE],
    [{ id: 'n', ...at, comments: [{ text: 'Hm.' }] }],
    [on('a')],
    [{ id: 'r', anchor: 'region 1', region: { x: 1 }, status: 'open' }],
  ])
    assert.deepEqual(check(block, { id: 'plan', threads }), [], JSON.stringify(threads));
  assert.notDeepEqual(check(block, { id: 'plan', threads: [{ status: 'resolved' }] }), [], 'an entry needs its id');
});

test('6.14 a host says in the call which entries have the wrong shape, and that threads sent with an outcome aren’t applied', () => {
  const text = (/** @type {any} */ block) => queuedText('update_block', { block });
  const bad = { id: 'a', comments: ['Done.'] };
  for (const block of [
    { id: 'plan', threads: [bad, DONE] },
    { ...base, content: 'x', threads: [bad, DONE] },
  ]) {
    assert.equal(hostUpdateRefusal(block), null, 'and the rest is sent');
    assert.match(text(block), /a was left out: comments\[0\] must be an object, not a string\. The rest was sent\. If Postbox refuses it/);
  }
  assert.doesNotMatch(text({ id: 'plan', threads: [DONE] }), /left out|The rest/);
  assert.match(text({ id: 'plan', outcome: 'Filed.', threads: [DONE] }), /Your threads weren’t applied: send them as \{ id, threads \}\./);
});

/** @coder’s review, shown from its host, with two comments of @critic’s on it, and the host’s turn. */
async function onHost() {
  const r = rig();
  r.rt.sendMessage(r.t.id, { text: 'Draft it.' });
  await until(() => starts(r.d).length, 'the host’s turn');
  const [{ turn }] = starts(r.d);
  const call = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ block) => {
    r.link.hear({ type: 'tool', turn, id, name, args: { block } });
    const reply = () => r.link.sent.find((/** @type {any} */ m) => m.type === 'reply' && m.id === id);
    return until(reply, `the reply to ${id}`).then(reply);
  };
  assert.equal((await call('c1', 'show_block', { ...base, content: 'One.\nTwo.' })).ok, true);
  const item = reviewItem(
    r.rt,
    r.t.id,
    r.store.items(r.t.id).find((/** @type {any} */ i) => i.block?.id === 'plan'),
  );
  arrange.setItem(r.rt, r.t.id, item.id, { block: { ...item.block, threads: [on('a', { line: 1 }), on('b', { line: 2 })] } });
  const told = () => (r.se().context ?? []).filter((/** @type {string} */ c) => /update_block call/.test(c));
  const end = async () => {
    r.d.end(turn);
    await settled(r);
  };
  return { call, told, end };
}

test('6.14 an agent on a host is told at its next turn what its update left out, once, and not what it needn’t hear', async () => {
  const { call, told, end } = await onHost();
  const reply = await call('c2', 'update_block', {
    id: 'plan',
    threads: [
      { id: 'a', status: 'resolved' },
      { id: 'typo', status: 'resolved' },
    ],
  });
  assert.equal(reply.ok, true, reply.text);
  assert.deepEqual(told().length, 1);
  assert.match(told()[0], /Your update_block call from the host went through, but not all of it: typo was left out: the review has no thread with that id/);
  // A whole copy that says nothing new, with another that does: the agent has nothing to do about it.
  await call('c3', 'update_block', {
    id: 'plan',
    threads: [on('a', { line: 1 }), { id: 'b', comments: [{ text: 'Done.' }] }, { id: 'b', status: 'resolved' }],
  });
  assert.equal(told().length, 1);
  await end();
});
