// #2214: only a change to a review’s content (or its files) is a revision. The author’s reply, resolve or reopen is
// written in place, so the count the header, the receipt and the reviewers’ bar read stays the content’s
// (designs/review-experience.md, “Revisions don’t move the person”).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { reviewIn } from './review-item.mjs';

const base = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown' };
const draft = { ...base, content: '# Plan\n\nWe index first.\nLast line.' };

function setup() {
  const store = new Store(null);
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({ name: 'mock', async folderFor() {}, fork() {}, async deliver() {} }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const personas = ['researcher', 'critic'].map((handle) => rt.createPersona({ handle }).id);
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: personas });
  const [mine, theirs] = ['researcher', 'critic'].map((h) => arrange.agentIn(rt, t.id, h));
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  const item = () => reviewIn(rt, t.id, 'plan');
  const update = async (block) => {
    const r = await rt.toolsFor(mine.id).update_block({ block });
    assert.equal(r.ok, true, r.message);
    return r;
  };
  return { rt, t, mine, theirs, item, update };
}

/** The block’s threads with the author’s reply in each open one. @param {any[]} threads @param {string} text */
const replied = (threads, text) => threads.map((t) => (t.status === 'open' ? { ...t, comments: [...t.comments, { author: '@researcher', text }] } : t));

test('#2214 the author’s reply, resolve and reopen leave the revision as it was; a content change counts', async () => {
  const { rt, theirs, item, update } = setup();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] });
  assert.equal(item().revision ?? 1, 1);

  await update({ ...draft, threads: replied(item().block.threads, 'Because the queue waits on it.') });
  assert.equal(item().revision ?? 1, 1, 'a reply is not a revision');
  assert.deepEqual(
    item().block.threads[0].comments.map((c) => c.text),
    ['Why first?', 'Because the queue waits on it.'],
    'and it is written',
  );

  await update({ ...draft, threads: item().block.threads.map((t) => ({ ...t, status: 'resolved' })) });
  assert.equal(item().revision ?? 1, 1, 'a resolve is not a revision');
  await update({ ...draft, threads: item().block.threads.map((t) => ({ ...t, status: 'open' })) });
  assert.equal(item().revision ?? 1, 1, 'nor a reopen');
  await update({
    ...draft,
    threads: [...item().block.threads, { id: 'own-1', status: 'open', line: 4, comments: [{ author: '@researcher', text: 'Mine.' }] }],
  });
  assert.equal(item().revision ?? 1, 1, 'nor the author’s own new thread');

  await update({ ...draft, content: `${draft.content}\nA new line.`, previous: draft.content, threads: item().block.threads });
  assert.equal(item().revision, 2, 'a content change is the next revision');
});

test('#2214 a reply on a review the person answered keeps their answer, and the revision', async () => {
  const { rt, t, theirs, item, update } = setup();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 4, text: 'Cut it.' }] }, 1);
  item().answer.read = true;

  await update({ ...draft, threads: replied(item().block.threads, 'Answered.') });
  assert.equal(item().revision ?? 1, 1, 'still the revision the person answered');
  assert.equal(item().answered, true, 'and their answer stands');
  assert.equal(item().answer.values.verdict, 'request_changes');
  assert.ok(
    item().block.threads.every((th) => th.comments.at(-1).text === 'Answered.'),
    'the replies are written',
  );
});

test('#2214 thirty content revisions with a reply between each read as revision 31', async () => {
  const { rt, theirs, item, update } = setup();
  let content = draft.content;
  for (let n = 1; n <= 30; n++) {
    await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', revision: n, comments: [{ line: 3, text: `Round ${n}.` }] });
    await update({ ...draft, content, threads: replied(item().block.threads, `Reply ${n}.`) });
    const next = `${content}\nLine ${n}.`;
    await update({ ...draft, content: next, previous: content, threads: item().block.threads });
    content = next;
  }
  assert.equal(item().revision, 31);
  assert.deepEqual(
    item().reviews.map((r) => [r.revision, r.threads]),
    [[30, ['critic-30']]],
    'its newest review is on the content revision it read, and an older comment’s entry goes',
  );
});

test('#2214 a new title, format, language or filename keeps the revision and its diff; a content change keeps the previous it sent', async () => {
  const { rt, t, item, update } = setup();
  const v2 = `${draft.content}\nA new line.`;
  await update({ ...draft, content: v2, previous: draft.content });
  assert.equal(item().revision, 2);
  assert.equal(item().block.previous, draft.content, 'a revision’s diff is the previous it sent');
  const waiting = await update({ ...draft, content: v2, title: 'plan-v2.md' });
  assert.equal(item().revision, 2, 'a title alone is no revision');
  assert.match(waiting.message, /^Updated the title of plan; it waits on the person/, 'the reply names what was written');
  assert.equal(item().block.title, 'plan-v2.md', 'and it’s written');
  assert.equal(item().block.previous, draft.content, 'so the diff stays revision 2’s');
  await update({ ...draft, content: v2, title: 'plan-v2.md', format: 'code', language: 'markdown', filename: 'plan.md' });
  assert.equal(item().revision, 2, 'nor a format, language or filename');
  // The same on a review the person answered: it stays answered.
  await rt.act(t.id, item().id, 'submit', { verdict: 'approve', comments: [] }, 2);
  item().answer.read = true;
  const r = await update({ ...draft, content: v2, title: 'Final plan', format: 'code', language: 'markdown', filename: 'plan.md' });
  assert.equal(item().revision, 2);
  assert.equal(item().answered, true);
  assert.equal(item().block.previous, draft.content, 'the answered revision’s diff is kept too');
  assert.match(r.message, /^Updated the title of plan; it’s accepted/, 'the reply names what was written, not the previous it kept');
});

test('#2214 an app review’s app is what it reviews: another app is the next revision', async () => {
  const { t, update, rt, mine } = setup();
  const app = { id: 'rv-app', type: 'review', version: 1, title: 'The app', fallback: 'Review the app.', format: 'app' };
  for (const id of ['one', 'two']) assert.equal(rt.toolsFor(mine.id).show_app({ id, title: id, code: '<p>hi</p>', permissions: [] }).ok, true);
  assert.equal(rt.toolsFor(mine.id).show_block({ block: { ...app, appId: 'one' } }).ok, true);
  const appItem = () => reviewIn(rt, t.id, 'rv-app');
  await update({ ...app, appId: 'one', title: 'Renamed' });
  assert.equal(appItem().revision ?? 1, 1);
  await update({ ...app, appId: 'two' });
  assert.equal(appItem().revision, 2);
});

test('#2214 an app review the person approved asks again once its app has a new version, though the author only replies', async () => {
  const { t, rt, mine, theirs } = setup();
  const tools = rt.toolsFor(mine.id);
  const app = { id: 'rv-app', type: 'review', version: 1, title: 'The app', fallback: 'Review the app.', format: 'app', appId: 'one' };
  assert.equal(tools.show_app({ id: 'one', title: 'One', code: '<p>v1</p>', permissions: [] }).ok, true);
  assert.equal(tools.show_block({ block: app }).ok, true);
  const it = () => reviewIn(rt, t.id, 'rv-app');
  await rt.act(t.id, it().id, 'submit', { verdict: 'approve', comments: [] }, 1);
  it().answer.read = true;
  const said = await rt.toolsFor(theirs.id).review_block({ blockId: 'rv-app', comments: [{ anchor: 'the app', text: 'The footer clips.' }] });
  assert.equal(said.ok, true, said.message);
  assert.equal((await tools.update_app({ id: 'one', code: '<p>v2</p>' })).ok, true);
  const threads = it().block.threads.map((th) => ({ ...th, status: 'resolved', comments: [...th.comments, { author: '@researcher', text: 'Fixed in v2.' }] }));
  const r = await tools.update_block({ block: { ...app, threads } });
  assert.equal(r.ok, true, r.message);
  assert.equal(it().revision, 2, 'the new app version is the next revision');
  assert.equal(it().answered, false, 'so the approval of the old app asks again');
  // Revision 2 is measured against the app it was made on: the author’s next reply is no revision.
  const reply = (/** @type {string} */ text) =>
    tools.update_block({
      block: { ...app, threads: it().block.threads.map((th) => ({ ...th, comments: [...th.comments, { author: '@researcher', text }] })) },
    });
  assert.equal((await reply('On it.')).ok, true);
  assert.equal(it().revision, 2, 'a reply on the revision of the new app is none');
  // The person approves revision 2; the author’s next reply is no revision, and their approval stands.
  await rt.act(t.id, it().id, 'submit', { verdict: 'approve', comments: [] }, 2);
  it().answer.read = true;
  const again = await tools.update_block({
    block: { ...app, threads: it().block.threads.map((th) => ({ ...th, comments: [...th.comments, { author: '@researcher', text: 'Thanks.' }] })) },
  });
  assert.equal(again.ok, true, again.message);
  assert.equal(it().revision, 2, 'a reply after the app’s revision is none');
  assert.equal(it().answered, true, 'and the approval stands');
});

test('#2214 an app review answered on its app’s newer version, the review’s next revision, keeps the answer through a reply', async () => {
  const { t, rt, mine } = setup();
  const tools = rt.toolsFor(mine.id);
  const app = { id: 'rv-app', type: 'review', version: 1, title: 'The app', fallback: 'Review the app.', format: 'app', appId: 'one' };
  assert.equal(tools.show_app({ id: 'one', title: 'One', code: '<p>v1</p>', permissions: [] }).ok, true);
  assert.equal(tools.show_block({ block: app }).ok, true);
  const it = () => reviewIn(rt, t.id, 'rv-app');
  // The app moves on to v2 before the person looks; they approve what the page shows, v2.
  assert.equal((await tools.update_app({ id: 'one', code: '<p>v2</p>' })).ok, true);
  await rt.act(t.id, it().id, 'submit', { verdict: 'approve', comments: [] }, 2);
  it().answer.read = true;
  const reply = () => tools.update_block({ block: { ...app, title: `The app, ${Date.now()}` } });
  assert.equal((await reply()).ok, true);
  assert.equal(it().revision, 2, 'measured against the app they approved, not the one shown first');
  assert.equal(it().answered, true);
});

test('#2214 an answered review sent back unchanged, previous left out, asks nothing again (the owner, 12 December 2026)', async () => {
  const { t, rt, item, update } = setup();
  const v2 = `${draft.content}\nA new line.`;
  await update({ ...draft, content: v2, previous: draft.content });
  await rt.act(t.id, item().id, 'submit', { verdict: 'approve', comments: [] }, 2);
  item().answer.read = true;
  const r = await update({ ...draft, content: v2 });
  assert.match(r.message, /^Nothing in plan changed/);
  assert.equal(item().answered, true);
  assert.equal(item().revision, 2);
});

test('#2214 an outcome on an answered block, then a fallback-only update, keeps it answered with its outcome', async () => {
  const { t, rt, mine } = setup();
  const tools = rt.toolsFor(mine.id);
  const pick = {
    id: 'pick',
    type: 'choice',
    version: 1,
    fallback: 'Pick one.',
    prompt: 'Which?',
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
  };
  assert.equal(tools.show_block({ block: pick }).ok, true);
  const it = () => reviewIn(rt, t.id, 'pick');
  await rt.act(t.id, it().id, 'choose', { selected: ['a'] }, 1);
  it().answer.read = true;
  assert.equal((await tools.update_block({ block: { id: 'pick', outcome: 'Done A.' } })).ok, true);
  const r = await tools.update_block({ block: { ...pick, fallback: 'Pick one, please.' } });
  assert.equal(r.ok, true, r.message);
  assert.equal(it().revision ?? 1, 1);
  assert.equal(it().answered, true);
  assert.equal(it().block.outcome, 'Done A.');
});

test('#2214 an update_app that keeps the code is no revision of its review; a closed review opens again only for new code', async () => {
  const { t, rt, mine } = setup();
  const tools = rt.toolsFor(mine.id);
  const app = { id: 'rv-app', type: 'review', version: 1, title: 'The app', fallback: 'Review the app.', format: 'app', appId: 'one' };
  assert.equal(tools.show_app({ id: 'one', title: 'One', code: '<p>v1</p>', permissions: [] }).ok, true);
  assert.equal(tools.show_block({ block: app }).ok, true);
  const it = () => reviewIn(rt, t.id, 'rv-app');
  await rt.act(t.id, it().id, 'submit', { verdict: 'approve', comments: [] }, 1);
  it().answer.read = true;
  assert.equal((await tools.update_app({ id: 'one', code: '<p>v1</p>', permissions: ['net.fetch'] })).ok, true);
  assert.equal((await tools.update_block({ block: { ...app, title: 'Renamed' } })).ok, true);
  assert.equal(it().revision ?? 1, 1, 'the same code, a new version: no revision');
  assert.equal(it().answered, true);
  // Withdrawn: closed, and a title opens nothing (the owner, 12 December 2026: “Yes, only changes”). New code does.
  assert.equal((await tools.update_block({ block: { id: 'rv-app', withdraw: 'Stale.' } })).ok, true);
  const r = await tools.update_block({ block: { ...app, title: 'Again' } });
  assert.match(r.message, /still closed: you withdrew it.*Only a real change to the app’s code/);
  assert.equal(it().revision ?? 1, 1);
  assert.ok(it().closed);
  assert.equal((await tools.update_app({ id: 'one', code: '<p>v2</p>' })).ok, true);
  assert.equal((await tools.update_block({ block: { ...app, title: 'Again' } })).ok, true);
  assert.equal(it().revision, 2);
  assert.equal(it().closed, null);
});

test('#2214 an app review answered on a version that doesn’t exist, or with no code recorded, asks again on its next update', async () => {
  for (const how of ['no such version', 'no code recorded']) {
    const { t, rt, mine } = setup();
    const tools = rt.toolsFor(mine.id);
    const app = { id: 'rv-app', type: 'review', version: 1, title: 'The app', fallback: 'Review the app.', format: 'app', appId: 'one' };
    assert.equal(tools.show_app({ id: 'one', title: 'One', code: '<p>v1</p>', permissions: [] }).ok, true);
    assert.equal(tools.show_block({ block: app }).ok, true);
    const it = () => reviewIn(rt, t.id, 'rv-app');
    await rt.act(t.id, it().id, 'submit', { verdict: 'approve', comments: [], ...(how === 'no such version' ? { shownVersion: 99 } : {}) }, 1);
    if (how === 'no code recorded') {
      const { appCode: _c, ...rest } = it();
      arrange.setItem(rt, t.id, it().id, { ...rest, appCode: undefined });
    }
    it().answer.read = true;
    assert.equal((await tools.update_block({ block: { ...app, title: 'Renamed' } })).ok, true);
    assert.equal(it().revision, 2, how);
    assert.equal(it().answered, false, how);
  }
});
