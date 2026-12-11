// #2214: only a change to a review’s content (or its files) is a revision. The author’s reply, resolve or reopen is
// written in place, so the count the header, the receipt and the reviewers’ bar read stays the content’s
// (designs/review-experience.md, “Revisions don’t move the person”).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';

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
  const item = () => store.items(t.id).find((i) => i.kind === 'block' && i.block.id === 'plan');
  const update = (block) => {
    const r = rt.toolsFor(mine.id).update_block({ block });
    assert.equal(r.ok, true, r.message);
    return r;
  };
  return { rt, t, mine, theirs, item, update };
}

/** The block’s threads with the author’s reply in each open one. @param {any[]} threads @param {string} text */
const replied = (threads, text) => threads.map((t) => (t.status === 'open' ? { ...t, comments: [...t.comments, { author: '@researcher', text }] } : t));

test('#2214 the author’s reply, resolve and reopen leave the revision as it was; a content change counts', () => {
  const { rt, theirs, item, update } = setup();
  rt.toolsFor(theirs.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] });
  assert.equal(item().revision ?? 1, 1);

  update({ ...draft, threads: replied(item().block.threads, 'Because the queue waits on it.') });
  assert.equal(item().revision ?? 1, 1, 'a reply is not a revision');
  assert.deepEqual(
    item().block.threads[0].comments.map((c) => c.text),
    ['Why first?', 'Because the queue waits on it.'],
    'and it is written',
  );

  update({ ...draft, threads: item().block.threads.map((t) => ({ ...t, status: 'resolved' })) });
  assert.equal(item().revision ?? 1, 1, 'a resolve is not a revision');
  update({ ...draft, threads: item().block.threads.map((t) => ({ ...t, status: 'open' })) });
  assert.equal(item().revision ?? 1, 1, 'nor a reopen');
  update({ ...draft, threads: [...item().block.threads, { id: 'own-1', status: 'open', line: 4, comments: [{ author: '@researcher', text: 'Mine.' }] }] });
  assert.equal(item().revision ?? 1, 1, 'nor the author’s own new thread');

  update({ ...draft, content: `${draft.content}\nA new line.`, previous: draft.content, threads: item().block.threads });
  assert.equal(item().revision, 2, 'a content change is the next revision');
});

test('#2214 a reply on a review the person answered keeps their answer, and the revision', () => {
  const { rt, t, theirs, item, update } = setup();
  rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 4, text: 'Cut it.' }] }, 1);
  item().answer.read = true;

  update({ ...draft, threads: replied(item().block.threads, 'Answered.') });
  assert.equal(item().revision ?? 1, 1, 'still the revision the person answered');
  assert.equal(item().answered, true, 'and their answer stands');
  assert.equal(item().answer.values.verdict, 'request_changes');
  assert.ok(
    item().block.threads.every((th) => th.comments.at(-1).text === 'Answered.'),
    'the replies are written',
  );
});

test('#2214 thirty content revisions with a reply between each read as revision 31', () => {
  const { rt, theirs, item, update } = setup();
  let content = draft.content;
  for (let n = 1; n <= 30; n++) {
    rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: `Round ${n}.` }] });
    update({ ...draft, content, threads: replied(item().block.threads, `Reply ${n}.`) });
    const next = `${content}\nLine ${n}.`;
    update({ ...draft, content: next, previous: content, threads: item().block.threads });
    content = next;
  }
  assert.equal(item().revision, 31);
  assert.deepEqual(
    [...new Set(item().reviews.map((r) => r.revision))],
    Array.from({ length: 30 }, (_v, i) => i + 1),
    'each review is on the content revision it read',
  );
});

test('#2214 a new title, format, language or filename keeps the revision and its diff; a content change keeps the previous it sent', () => {
  const { rt, t, item, update } = setup();
  const v2 = `${draft.content}\nA new line.`;
  update({ ...draft, content: v2, previous: draft.content });
  assert.equal(item().revision, 2);
  assert.equal(item().block.previous, draft.content, 'a revision’s diff is the previous it sent');
  update({ ...draft, content: v2, title: 'plan-v2.md' });
  assert.equal(item().revision, 2, 'a title alone is no revision');
  assert.equal(item().block.title, 'plan-v2.md', 'and it’s written');
  assert.equal(item().block.previous, draft.content, 'so the diff stays revision 2’s');
  update({ ...draft, content: v2, title: 'plan-v2.md', format: 'code', language: 'markdown', filename: 'plan.md' });
  assert.equal(item().revision, 2, 'nor a format, language or filename');
  // The same on a review the person answered: it stays answered.
  rt.act(t.id, item().id, 'submit', { verdict: 'approve', comments: [] }, 2);
  item().answer.read = true;
  update({ ...draft, content: v2, title: 'Final plan' });
  assert.equal(item().revision, 2);
  assert.equal(item().answered, true);
});

test('#2214 an app review’s app is what it reviews: another app is the next revision', () => {
  const { t, update, rt, mine } = setup();
  const app = { id: 'rv-app', type: 'review', version: 1, title: 'The app', fallback: 'Review the app.', format: 'app' };
  for (const id of ['one', 'two']) assert.equal(rt.toolsFor(mine.id).show_app({ id, title: id, code: '<p>hi</p>', permissions: [] }).ok, true);
  assert.equal(rt.toolsFor(mine.id).show_block({ block: { ...app, appId: 'one' } }).ok, true);
  const appItem = () => rt.store.items(t.id).find((i) => i.block?.id === 'rv-app');
  update({ ...app, appId: 'one', title: 'Renamed' });
  assert.equal(appItem().revision ?? 1, 1);
  update({ ...app, appId: 'two' });
  assert.equal(appItem().revision, 2);
});
