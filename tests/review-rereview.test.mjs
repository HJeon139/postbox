// #2216: a reviewer hears when its threads are addressed, and re-reviews. The author’s resolve of a thread someone else
// started makes it addressed; its starter settles it, at its re-review, or the person does. A revision over a reviewer’s
// threads makes a Re-review entry for it, which one turn takes however many wait; a revision that touches none of its
// threads, or an author turn that doesn’t revise, wakes no one. Every review keeps its wake, approvals included
// (designs/review-experience.md, “Re-review”, decisions 1, 8 and 10).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';

const base = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown' };
const V1 = ['# Plan', '', 'We index first.', 'Then we cache.', 'Last line.'].join('\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** @param {(handle: string, m: any) => any} [onDeliver] */
function setup(onDeliver = () => {}) {
  const store = new Store(null);
  /** @type {{ handle: string, message: any }[]} */
  const heard = [];
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({
      name: 'mock',
      async folderFor() {},
      fork() {},
      async deliver(s, m, ctx) {
        heard.push({ handle: s.handle, message: m });
        await onDeliver(s.handle, m);
        // A turn a mention started owes a reply (#485).
        if (m.kind !== 'event') await ctx.text('On it.');
      },
    }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const handles = ['author', 'critic', 'perf'];
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: handles.map((handle) => rt.createPersona({ handle }).id) });
  const [author, critic, perf] = handles.map((h) => arrange.agentIn(rt, t.id, h));
  assert.equal(rt.toolsFor(author.id).show_block({ block: { ...base, content: V1 } }).ok, true);
  const item = () => store.items(t.id).find((i) => i.kind === 'block' && i.block.id === 'plan');
  const thread = (id) => item().block.threads.find((th) => th.id === id);
  const update = (block) => {
    const r = rt.toolsFor(author.id).update_block({ block: { ...base, content: item().block.content, threads: item().block.threads, ...block } });
    assert.equal(r.ok, true, r.message);
    return r;
  };
  const rereviews = (handle) => heard.filter((h) => h.handle === handle && h.message.event?.action === 'rereview');
  const settle = async () => {
    for (let i = 0; i < 200 && arrange.liveTurns(rt); i++) await sleep(5);
    await sleep(5);
  };
  return { rt, t, author, critic, perf, item, thread, update, heard, rereviews, settle };
}

test('#2216 the author’s resolve of a reviewer’s thread makes it addressed; its own thread resolves', async () => {
  const s = setup();
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  const own = { id: 'own-1', status: 'open', line: 4, comments: [{ author: '@author', text: 'Mine.' }] };
  s.update({ threads: [...s.item().block.threads, own] });
  s.update({ threads: s.item().block.threads.map((th) => ({ ...th, status: 'resolved' })) });
  assert.equal(s.thread('critic-1').status, 'addressed');
  assert.equal(s.thread('own-1').status, 'resolved');
  await s.settle();
  // Addressing a reviewer’s thread asks it to re-review, with or without a revision (the owner’s report: the author
  // resolved reviewers’ comments without their being asked again).
  assert.equal(s.rereviews('critic').length, 1, 'addressing without revising wakes its reviewer');
  assert.match(formatMessage(s.rereviews('critic')[0].message), /revised your review of “plan” to revision 1|addressed/);
});

test('#2216 a revision over a reviewer’s threads makes one re-review for it; one that touches none makes none', async () => {
  const s = setup();
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] });
  s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', verdict: 'comment', comments: [{ line: 5, text: 'Fine.' }] });
  await s.settle();
  // Line 3 changes, and critic’s thread is addressed; perf’s line 5 stays as it was.
  const v2 = V1.replace('We index first.', 'We index first, since the queue waits on it.');
  s.update({ content: v2, previous: V1, threads: s.item().block.threads.map((th) => (th.id === 'critic-1' ? { ...th, status: 'resolved' } : th)) });
  await s.settle();
  assert.equal(s.rereviews('critic').length, 1);
  assert.equal(s.rereviews('perf').length, 0, 'perf’s thread is untouched');
  assert.equal(s.heard.filter((h) => h.message.event?.action === 'rereview' && h.handle === 'author').length, 0);
  const said = formatMessage(s.rereviews('critic')[0].message);
  assert.match(said, /@author revised your review of “plan” to revision 2/);
  assert.match(said, /thread critic-1/);
  assert.match(said, /addressed/);
});

test('#2216 one turn takes a reviewer’s re-reviews however many revisions wait, and reads the newest', async () => {
  /** @type {() => void} */
  let release = () => {};
  let hold = true;
  const s = setup(async (handle, m) => {
    if (handle === 'critic' && hold && m.kind !== 'event') await new Promise((r) => (release = r));
  });
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] });
  // critic is busy with the person’s message while three revisions land over its thread.
  s.rt.sendMessage(s.t.id, { text: '@critic look at the rest too' });
  for (let i = 0; i < 100 && !s.heard.some((h) => h.handle === 'critic'); i++) await sleep(5);
  let content = V1;
  for (const n of [2, 3, 4]) {
    const next = content.replace(/We index first[^\n]*/, `We index first (revision ${n}).`);
    s.update({ content: next, previous: content });
    content = next;
  }
  hold = false;
  release();
  await s.settle();
  for (let i = 0; i < 100 && !s.rereviews('critic').length; i++) await sleep(5);
  assert.equal(s.rereviews('critic').length, 1, 'one turn for all three');
  assert.match(formatMessage(s.rereviews('critic')[0].message), /to revision 4/);
});

test('#2216 a reviewer’s approve settles its addressed threads, and still wakes the author; resolve and reopen name threads', async () => {
  const s = setup();
  s.rt.toolsFor(s.critic.id).review_block({
    blockId: 'plan',
    verdict: 'request_changes',
    comments: [
      { line: 3, text: 'Why first?' },
      { line: 4, text: 'Cache what?' },
    ],
  });
  await s.settle();
  s.update({ threads: s.item().block.threads.map((th) => ({ ...th, status: 'resolved' })) });
  assert.deepEqual(
    s.item().block.threads.map((th) => th.status),
    ['addressed', 'addressed'],
  );
  const reopened = s.rt
    .toolsFor(s.critic.id)
    .review_block({ blockId: 'plan', verdict: 'request_changes', reopen: ['critic-2'], comments: [{ threadId: 'critic-2', text: 'Not yet.' }] });
  assert.equal(reopened.ok, true, reopened.message);
  assert.equal(s.thread('critic-2').status, 'open');
  assert.equal(s.thread('critic-1').status, 'addressed', 'a re-review settles only what it names, or approves');
  await s.settle();
  const before = s.heard.filter((h) => h.handle === 'author' && h.message.event?.action === 'review').length;
  const approved = s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'approve' });
  assert.equal(approved.ok, true, approved.message);
  assert.equal(s.thread('critic-1').status, 'resolved', 'approve settles its addressed threads');
  assert.equal(s.thread('critic-2').status, 'open', 'an open one stays open');
  await s.settle();
  assert.equal(s.heard.filter((h) => h.handle === 'author' && h.message.event?.action === 'review').length, before + 1, 'the approval wakes the author');
  // Only its own threads.
  s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', comments: [{ line: 5, text: 'Fine.' }] });
  const theirs = s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', resolve: ['perf-1'] });
  assert.equal(theirs.ok, false);
  assert.match(theirs.message, /perf-1 isn’t a thread you started/);
});

test('#2216 the person settles any addressed thread', async () => {
  const s = setup();
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  s.update({ threads: s.item().block.threads.map((th) => ({ ...th, status: 'resolved' })) });
  assert.equal(s.thread('critic-1').status, 'addressed');
  s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  assert.equal(s.thread('critic-1').status, 'resolved');
});

test('#2216 a reviewer’s re-review turn leaves the person’s unread answer to the author unread', async () => {
  /** @type {Record<string, () => void>} */
  const release = {};
  const s = setup(async (handle, m) => {
    if (m.kind !== 'event' && !release[handle]) await new Promise((r) => (release[handle] = r));
  });
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  // Both are busy: critic’s re-review and the person’s answer to revision 2 wait.
  s.rt.sendMessage(s.t.id, { text: '@author @critic keep going' });
  for (let i = 0; i < 100 && !(release.author && release.critic); i++) await sleep(5);
  s.update({ content: V1.replace('We index first.', 'We index first, now.'), previous: V1 });
  s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 4, text: 'Cut it.' }] }, 2);
  release.critic();
  for (let i = 0; i < 100 && !s.rereviews('critic').length; i++) await sleep(5);
  await sleep(20);
  assert.equal(s.rereviews('critic').length, 1);
  assert.equal(s.item().answer.read, false, 'the author hasn’t read it');
  const r = s.rt.toolsFor(s.author.id).update_block({ block: { ...base, content: V1, threads: s.item().block.threads } });
  assert.equal(r.ok, false, 'so an update over it is refused (#123)');
  release.author();
  await s.settle();
});

test('#2216 an author turn that only replies, without revising or addressing, wakes no reviewer', async () => {
  const s = setup();
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  s.update({ threads: s.item().block.threads.map((th) => ({ ...th, comments: [...th.comments, { author: '@author', text: 'Looking.' }] })) });
  await s.settle();
  assert.equal(s.thread('critic-1').status, 'open');
  assert.equal(s.rereviews('critic').length, 0);
});
