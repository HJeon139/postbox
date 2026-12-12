// #2213: a thread’s review files go with it, and only with it: after an erase, after one a crash cut off at each step, and
// not when the erase never reached the disk (designs/review-experience.md, “Older revisions”).

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDataFolder } from '../server/data-folder.mjs';
import { settleErased } from '../server/review-folders.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { heldStore, setup } from './stop-reply-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const DRAFT = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown' };

/** Conversations on disk, each with a review on its second revision, so its first text is kept. @param {any} [store] */
async function rooms(store) {
  store ??= await new Store(await tempDir('pb-review-folders-')).load();
  const { rt, t } = await setup(async () => {}, store);
  const revise = (/** @type {any} */ session, /** @type {string} */ content, /** @type {any} */ turn = null) => {
    const r = rt.toolsFor(session.id, turn).update_block({ block: { ...DRAFT, content } });
    assert.equal(r.ok, true, r.message);
  };
  const shown = (/** @type {string} */ title) => {
    const thread = rt.createThread({ projectId: 'p1', title, personaIds: [arrange.persona(rt, 'researcher').id] });
    const session = arrange.sessionsIn(rt, thread.id)[0];
    assert.equal(rt.toolsFor(session.id).show_block({ block: { ...DRAFT, content: 'The same text.' } }).ok, true);
    revise(session, 'Changed.');
    return { thread, session };
  };
  const folders = async () => (await readdir(join(store.dir, 'reviews')).catch(() => [])).sort();
  /** The folders, once they’re these: an erase removes its own after it’s on disk. @param {string[]} want */
  const left = async (want) => {
    for (let i = 0; i < 200 && (await folders()).join() !== [...want].sort().join(); i++) await new Promise((ok) => setTimeout(ok, 5));
    assert.deepEqual(await folders(), [...want].sort());
  };
  return { store, rt, t, shown, revise, folders, left };
}
const textIn = async (/** @type {string} */ dir, /** @type {string} */ id) => {
  const [item] = await readdir(join(dir, 'reviews', id));
  return readFile(join(dir, 'reviews', id, item, '1'), 'utf8');
};

test('#2213 a deleted conversation’s texts go, and the same text in another stays', async () => {
  const { store, rt, shown, left } = await rooms();
  const [a, b] = [shown('A'), shown('B')];
  rt.deleteThread(a.thread.id);
  await left([b.thread.id]);
  assert.equal(await textIn(store.dir, b.thread.id), 'The same text.');
  await store.close();
});

test('#2213 a topic thread’s texts go with its conversation', async () => {
  const { store, rt, shown, left } = await rooms();
  const a = shown('A');
  const root = arrange.post(rt, a.thread.id, { kind: 'user', text: 'In a thread.' });
  const topic = rt.startTopic(a.thread.id, root.id).threadId;
  const there = rt.toolsFor(a.session.id, /** @type {any} */ ({ threadId: topic }));
  assert.equal(there.show_block({ block: { ...DRAFT, id: 'topic', content: 'One.' } }).ok, true);
  assert.equal(there.update_block({ block: { ...DRAFT, id: 'topic', content: 'Two.' } }).ok, true);
  await left([a.thread.id, topic]);
  rt.deleteThread(a.thread.id);
  await left([]);
  await store.close();
});

test('#2213 an erase while a revision waits behind a held commit takes that revision’s text too', async () => {
  const h = await heldStore();
  const { store, rt, shown, revise, left } = await rooms(h.store);
  const a = shown('A');
  await store.flush();
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  revise(a.session, 'Again.');
  rt.deleteThread(a.thread.id);
  await left([`${a.thread.id}.erased`]);
  h.release();
  await commit;
  await left([]);
  await store.close();
});

test('#2213 an erase a crash cut off is finished at the next start: the files go if the thread did, and come back if not', async () => {
  const { store, rt, shown, left } = await rooms();
  const [a, b, c] = [shown('A'), shown('B'), shown('C')];
  rt.deleteThread(a.thread.id);
  await left([b.thread.id, c.thread.id]);
  await store.close();
  const at = (/** @type {string} */ name) => join(store.dir, 'reviews', name);
  // Cut off after the thread went and before its files did; and, for B, before the thread did.
  await mkdir(at(`${a.thread.id}.erased`));
  await writeFile(join(at(`${a.thread.id}.erased`), 'left'), 'x');
  await rename(at(b.thread.id), at(`${b.thread.id}.erased`));
  // A folder nothing names, and nothing set aside, isn’t deleted on that alone.
  await mkdir(at('th_unknown'));
  const again = await openDataFolder(store.dir);
  assert.deepEqual((await readdir(at(''))).sort(), [b.thread.id, c.thread.id, 'th_unknown'].sort());
  assert.equal(await textIn(store.dir, b.thread.id), 'The same text.');
  await again.store.close();
  const fresh = await openDataFolder(store.dir, { fresh: true });
  await assert.rejects(readdir(at('')), { code: 'ENOENT' }, 'a fresh start takes them all');
  await fresh.store.close();
});

test('#2213 an erase the disk refused is undone by Retry, with the conversation’s texts back', async () => {
  const h = await heldStore();
  const { store, rt, shown, left } = await rooms(h.store);
  store.onReload(() => settleErased(store));
  const a = shown('A');
  await store.flush();
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  commit.catch(() => {});
  await h.atSync;
  rt.deleteThread(a.thread.id);
  h.release(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));
  await assert.rejects(commit);
  await left([`${a.thread.id}.erased`]);
  await store.reload();
  assert.ok(store.state.threads[a.thread.id], 'the conversation is back');
  await left([a.thread.id]);
  assert.equal(await textIn(store.dir, a.thread.id), 'The same text.');
  await store.close();
});
