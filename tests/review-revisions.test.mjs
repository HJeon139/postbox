// #2213: what a review keeps of each revision it replaces: its text, in a file of its own under its conversation, and
// the threads started on it, each where it was there.

import assert from 'node:assert/strict';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { servedRevision } from '../server/review-revisions.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { heldStore, setup } from './stop-reply-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const DRAFT = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown' };
const TEXTS = ['One.\nTwo.', 'New.\nOne.\nTwo.', 'New.\nOne.\nTwo — “done”.'];

/** A room on disk with a review by @researcher, and @critic beside it. @param {any} [store] */
async function room(store) {
  store ??= await new Store(await tempDir('pb-review-revisions-')).load();
  const { rt, t } = await setup(async () => {}, store);
  const critic = rt.createPersona({ handle: 'critic', backend: 'claude-code' });
  const show = (/** @type {any} */ thread) => {
    const author = rt.toolsFor(arrange.agentIn(rt, thread.id, 'researcher').id);
    const reviewer = rt.toolsFor(arrange.agentIn(rt, thread.id, 'critic').id);
    assert.equal(author.show_block({ block: { ...DRAFT, content: TEXTS[0] } }).ok, true);
    const item = () => store.pending.items(thread.id).find((/** @type {any} */ i) => i.block?.id === 'plan');
    const update = (/** @type {any} */ change) => {
      const now = item().block;
      return author.update_block({ block: { ...DRAFT, content: now.content, threads: now.threads, ...change } });
    };
    const revise = (/** @type {any} */ change) => {
      const r = update(change);
      assert.equal(r.ok, true, r.message);
    };
    const text = async (/** @type {number | string} */ n) => (await servedRevision(store, thread.id, item().id, String(n)))?.bytes.toString() ?? null;
    return {
      thread,
      item,
      update,
      revise,
      text,
      says: (/** @type {any[]} */ comments) => reviewer.review_block({ blockId: 'plan', revision: item().revision, comments }),
    };
  };
  const open = (/** @type {string} */ title) =>
    show(rt.createThread({ projectId: 'p1', title, personaIds: [arrange.persona(rt, 'researcher').id, critic.id] }));
  const files = async () => (await readdir(join(store.dir, 'reviews'), { recursive: true }).catch(() => [])).filter((n) => /\.texts\/\d+$/.test(n)).sort();
  return { store, rt, t, open, files };
}

test('#2213 each text a revision replaces is read back as it was, and none is in the review itself', async () => {
  const { store, open } = await room();
  const r = open('Plan');
  for (const content of TEXTS.slice(1)) r.revise({ content });
  await store.flush();
  assert.deepEqual([await r.text(1), await r.text(2)], TEXTS.slice(0, 2));
  assert.equal(await r.text(3), null, 'the revision on screen is the block’s');
  assert.equal(JSON.stringify(r.item().past).includes('One'), false);
  assert.deepEqual(
    r.item().past.map((/** @type {any} */ p) => p.revision),
    [1, 2],
  );
  await store.close();
});

test('#2213 a thread is filed once, under the revision it was started on, where it was there', async () => {
  const { store, open } = await room();
  const r = open('Plan');
  assert.equal(
    r.says([
      { line: 2, text: 'Why two?' },
      { line: 1, col: 1, endLine: 1, endCol: 3, quote: 'One', text: 'Which?' },
    ]).ok,
    true,
  );
  r.revise({ content: TEXTS[1] });
  assert.equal(r.says([{ line: 1, text: 'New?' }]).ok, true);
  // A reply or a resolve is no revision, so it files nothing.
  r.revise({ title: 'The plan' });
  assert.equal(r.item().past.length, 1);
  r.revise({ content: TEXTS[2] });
  assert.deepEqual(
    r.item().past.map((/** @type {any} */ p) => p.threads),
    [
      [
        { id: 'critic-1', line: 2 },
        { id: 'critic-2', line: 1, col: 1, endLine: 1, endCol: 3 },
      ],
      [{ id: 'critic-3', line: 1 }],
    ],
  );
  assert.equal(r.item().block.threads[0].line, 3, 'while its line in the draft went on with the text');
  await store.close();
});

test('#2213 an id its author drops and uses again is filed as the new thread it is, and past names no thread that’s gone', async () => {
  const { store, rt, open } = await room();
  const r = open('Plan');
  const mine = (/** @type {number} */ line, /** @type {string} */ text) => [{ id: 't1', line, status: 'open', comments: [{ author: '@researcher', text }] }];
  const places = () => r.item().past.map((/** @type {any} */ p) => p.threads);
  r.revise({ threads: mine(1, 'First.') });
  r.revise({ content: TEXTS[1] });
  assert.deepEqual(places(), [[{ id: 't1', line: 1 }]]);
  // Dropped with no revision, and used again with none.
  r.revise({ threads: [] });
  assert.deepEqual(places(), [[]]);
  r.revise({ threads: mine(3, 'Second.') });
  r.revise({ content: TEXTS[2] });
  assert.deepEqual(places(), [[], [{ id: 't1', line: 3 }]]);
  // Dropped by a revision.
  r.revise({ content: TEXTS[0], threads: [] });
  assert.deepEqual(places(), [[], [], []]);
  // Dropped while the review is answered, and stays so.
  r.revise({ threads: mine(1, 'Third.') });
  r.revise({ content: TEXTS[1] });
  assert.equal(places().at(-1).length, 1);
  arrange.setItem(rt, r.thread.id, r.item().id, { answered: true, answer: { action: 'submit', values: { verdict: 'comment' }, revision: 5, read: true } });
  r.revise({ threads: [] });
  assert.equal(r.item().answered, true);
  assert.deepEqual(places().at(-1), []);
  await store.close();
});

test('#2213 a revision is kept with when it came, whatever changed in it since, and what its text was', async () => {
  const { store, rt, open } = await room();
  const r = open('Plan');
  const shownAt = r.item().at;
  await new Promise((ok) => setTimeout(ok, 5));
  r.revise({ title: 'The plan' });
  assert.ok(r.item().updatedAt > shownAt);
  r.revise({ content: TEXTS[1], format: 'code', language: 'js' });
  const { revisedAt } = r.item();
  await new Promise((ok) => setTimeout(ok, 5));
  r.revise({ title: 'A plan', format: 'code', language: 'js' });
  r.revise({ content: TEXTS[2] });
  assert.deepEqual(
    r.item().past.map((/** @type {any} */ p) => [p.at, p.format, p.language, p.title]),
    [
      [shownAt, 'markdown', undefined, 'The plan'],
      [revisedAt, 'code', 'js', 'A plan'],
    ],
  );
  // One from before this, past its first revision, doesn’t know.
  arrange.setItem(rt, r.thread.id, r.item().id, { revisedAt: undefined });
  r.revise({ content: TEXTS[0] });
  assert.equal(r.item().past.at(-1).at, null);
  assert.equal('title' in r.item().past.at(-1), false, 'nor a title, when the next one has the same');
  await store.close();
});

test('#2213 only a revision its review names is served: not another review’s, a path, or a file that changed', async () => {
  const { store, open, files } = await room();
  const r = open('Plan');
  const other = open('Other');
  r.revise({ content: TEXTS[1] });
  await store.flush();
  const id = r.item().id;
  for (const [thread, item, n] of [
    [other.thread.id, id, '1'],
    [r.thread.id, other.item().id, '1'],
    [r.thread.id, id, '2'],
    [r.thread.id, id, '01'],
    ['../reviews', id, '1'],
    [r.thread.id, `../${r.thread.id}/${id}`, '1'],
  ])
    assert.equal(await servedRevision(store, thread, item, n), null, `${thread} ${item} ${n}`);
  const served = await servedRevision(store, r.thread.id, id, '1');
  assert.equal(served?.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(served?.headers['x-content-type-options'], 'nosniff');
  assert.match(served?.headers['content-security-policy'] ?? '', /^sandbox/);
  assert.equal(served?.headers['cache-control'], 'no-store');
  await writeFile(join(store.dir, 'reviews', (await files())[0]), 'Something else.');
  assert.equal(await r.text(1), null);
  await store.close();
});

test('#2213 a text is on disk before the commit that names it', async () => {
  const h = await heldStore();
  const { store, open, files } = await room(h.store);
  const r = open('Plan');
  await store.flush();
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  r.revise({ content: TEXTS[1] });
  assert.equal(store.items(r.thread.id).find((/** @type {any} */ i) => i.block?.id === 'plan').past, undefined, 'not committed yet');
  assert.equal((await files()).length, 1);
  h.release();
  await commit;
  await store.flush();
  assert.equal(await r.text(1), TEXTS[0]);
  await store.close();
});

test('#2213 a text that can’t be written refuses its revision, and says what to do next', async () => {
  const { store, open } = await room();
  const r = open('Plan');
  await writeFile(join(store.dir, 'reviews'), 'A file where the folder goes.');
  const said = r.update({ content: TEXTS[1] });
  assert.equal(said.ok, false);
  assert.match(said.message, /couldn’t keep the text of revision 1 \(.*\).*then send the update again/);
  assert.deepEqual([r.item().block.content, r.item().revision ?? 1, r.item().past], [TEXTS[0], 1, undefined], 'and nothing of it landed');
  await rm(join(store.dir, 'reviews'));
  r.revise({ content: TEXTS[1] });
  await store.flush();
  assert.equal(await r.text(1), TEXTS[0]);
  await store.close();
});

test('#2213 a file a crash left unnamed is written over when its revision comes again', async () => {
  const { store, open } = await room();
  const r = open('Plan');
  const folder = join(store.dir, 'reviews', r.thread.id, `${r.item().id}.texts`);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, '1'), 'Half of someth');
  assert.equal(await r.text(1), null, 'named by nothing');
  r.revise({ content: TEXTS[1] });
  await store.flush();
  assert.equal(await r.text(1), TEXTS[0]);
  assert.deepEqual(await readdir(folder), ['1'], 'with no draft beside it');
  await store.close();
});

test('#2213 only this account can read the texts, or list them', async () => {
  const { store, open } = await room();
  const r = open('Plan');
  r.revise({ content: TEXTS[1] });
  const mode = async (/** @type {string[]} */ ...at) => (await stat(join(store.dir, 'reviews', ...at))).mode & 0o777;
  const texts = [r.thread.id, `${r.item().id}.texts`];
  assert.deepEqual([await mode(), await mode(texts[0]), await mode(...texts), await mode(...texts, '1')], [0o700, 0o700, 0o700, 0o600]);
  await store.close();
});

test('#2213 a text that comes back is kept for each revision it was, and one sent again unchanged is no revision', async () => {
  const { store, open } = await room();
  const r = open('Plan');
  for (const content of [TEXTS[1], TEXTS[0], TEXTS[1]]) r.revise({ content });
  r.revise({ content: TEXTS[1] });
  await store.flush();
  assert.deepEqual([await r.text(1), await r.text(2), await r.text(3)], [TEXTS[0], TEXTS[1], TEXTS[0]]);
  assert.equal(r.item().past.length, 3);
  await store.close();
});

test('#2213 a review from before this keeps the text on screen at its next revision, and names none it never had', async () => {
  const { store, rt, open } = await room();
  const r = open('Plan');
  // As an older Postbox left it at revision 4: no past.
  arrange.setItem(rt, r.thread.id, r.item().id, { revision: 4 });
  r.revise({ content: TEXTS[1] });
  await store.flush();
  assert.deepEqual([await r.text(3), await r.text(4)], [null, TEXTS[0]]);
  assert.deepEqual(
    r.item().past.map((/** @type {any} */ p) => p.revision),
    [4],
  );
  await store.close();
});

test('#2213 an app review’s revisions are listed, with no text, since its app keeps its own versions', async () => {
  const { store, rt, open } = await room();
  const { thread } = open('Plan');
  const tools = rt.toolsFor(arrange.agentIn(rt, thread.id, 'researcher').id);
  const app = (/** @type {string} */ code) => ({ id: 'board', title: 'Board', code });
  assert.equal(tools.show_app(app('<p>One</p>')).ok, true);
  const block = { id: 'look', type: 'review', version: 1, title: 'Board', fallback: 'The board', format: 'app', appId: 'board' };
  assert.equal(tools.show_block({ block }).ok, true);
  assert.equal(tools.update_app(app('<p>Two</p>')).ok, true);
  assert.equal(tools.update_block({ block }).ok, true);
  const item = store.pending.items(thread.id).find((/** @type {any} */ i) => i.block?.id === 'look');
  assert.deepEqual(
    item.past.map((/** @type {any} */ p) => [p.revision, p.sha256]),
    [[1, undefined]],
  );
  await store.close();
});

test('#2213 the three-hundredth revision writes what the third does: one text, and one file', async () => {
  const { store, open, files } = await room();
  const r = open('Plan');
  const text = (/** @type {number} */ n) => `${n}\n${'A line of the draft.\n'.repeat(400)}`;
  const took = [];
  for (let n = 2; n <= 301; n++) {
    const t0 = performance.now();
    r.revise({ content: text(n) });
    took.push(performance.now() - t0);
    if (n === 4 || n === 301) assert.equal((await files()).length, n - 1, 'one more file');
  }
  const median = (/** @type {number[]} */ xs) => xs.toSorted((a, b) => a - b)[xs.length >> 1];
  const [early, late] = [median(took.slice(0, 40)), median(took.slice(-40))];
  assert.ok(late < early * 3 + 5, `${late.toFixed(1)} ms at revision 300, ${early.toFixed(1)} ms early on`);
  await store.flush();
  assert.equal(await r.text(300), text(300));
  await store.close();
});
