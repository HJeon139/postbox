// A delete takes its conversations’ review files or changes nothing (server/review-folders.mjs, withReviewsAside): every
// folder is set aside before anything is stopped or removed, whatever is deleted.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { deleteProject } from '../server/project-delete.mjs';
import { madeFolder, reviewFolder } from '../server/review-folders.mjs';
import { Store } from '../server/store.mjs';
import { fail } from '../server/store-retry.mjs';
import * as arrange from './arrange.mjs';
import { setup } from './stop-reply-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const DRAFT = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown' };

/** A project with two conversations, each with one agent, @solo, and a review whose first text is kept. */
async function two() {
  const store = await new Store(tempDir('pb-review-refused-')).load();
  const { rt, se, t } = await setup(async () => {}, store);
  store.emit('project', { id: 'p2', name: 'Two', folder: '/tmp' });
  const solo = rt.createPersona({ handle: 'solo', backend: 'claude-code' });
  const made = ['A', 'B'].map(async (title) => {
    const thread = rt.createThread({ projectId: 'p2', title, personaIds: [solo.id] });
    const session = arrange.sessionsIn(rt, thread.id)[0];
    const tools = rt.toolsFor(session.id);
    assert.equal(tools.show_block({ block: { ...DRAFT, content: 'The first text.' } }).ok, true);
    assert.equal((await tools.update_block({ block: { ...DRAFT, content: 'Changed.' } })).ok, true);
    return { thread, session };
  });
  const rooms = await Promise.all(made);
  await store.flush();
  const at = (/** @type {string} */ name) => join(/** @type {string} */ (store.dir), 'reviews', name);
  const folders = async () => (await readdir(at(''))).sort();
  const textOf = async (/** @type {string} */ id) => readFile(join(at(id), (await readdir(at(id))).filter((n) => !n.startsWith('it_new'))[0], '1'), 'utf8');
  /** The folders, once they’re these: a delete removes its own after it’s on disk. @param {string[]} want */
  const left = async (want) => {
    for (let i = 0; i < 200 && (await folders()).join() !== want.sort().join(); i++) await new Promise((ok) => setTimeout(ok, 5));
    assert.deepEqual(await folders(), want.sort());
  };
  return { store, rt, t, se, solo, rooms, at, folders, textOf, left };
}

/** What each kind of delete takes both conversations with, and how its refusal names it. */
const DELETES = /** @type {Record<string, { act: (r: any) => void, what: RegExp }>} */ ({
  'a conversation': { act: (r) => r.rt.deleteThread(r.rooms[1].thread.id), what: /, so this conversation wasn’t deleted/ },
  'the last agent of one': { act: (r) => r.rt.deleteSession(r.rooms[1].session.id), what: /, so @solo wasn’t deleted/ },
  'an agent in two': { act: (r) => r.rt.deletePersona(r.solo.id), what: /, so @solo wasn’t deleted/ },
  'a project of two': { act: (r) => deleteProject(r.rt, 'p2'), what: /, so this project wasn’t deleted/ },
});

for (const [name, { act, what }] of Object.entries(DELETES))
  test(`deleting ${name} is refused whole when one review folder can’t be set aside, before a turn is stopped`, async () => {
    const r = await two();
    const [a, b] = r.rooms.map((x) => x.thread.id);
    r.rt.sendMessage(b, { text: '@solo go on' });
    await r.store.flush();
    const live = arrange.liveTurns(r.rt);
    assert.equal(live, 1);
    // The second one’s name is taken, after the first was set aside.
    await mkdir(join(r.at(`${b}.erased`), 'in the way'), { recursive: true });
    const before = JSON.stringify(r.store.state);
    await assert.rejects(
      async () => act(r),
      (/** @type {any} */ e) => {
        assert.match(e.message, what);
        assert.match(e.message, /^Review files can’t be set aside \(E[A-Z]+\), so .* and nothing changed\. Check Postbox’s data folder, then try again\.$/);
        assert.equal(e.status, 503);
        return true;
      },
    );
    assert.equal(JSON.stringify(r.store.state), before, 'nothing changed');
    assert.equal(arrange.liveTurns(r.rt), live, 'its turn goes on');
    assert.deepEqual(await r.folders(), [a, b, `${b}.erased`].sort(), 'and each folder has its name');
    await rm(r.at(`${b}.erased`), { recursive: true });
    await act(r);
    const gone = name === 'an agent in two' || name === 'a project of two' ? [] : [a];
    await r.left(gone);
    for (const id of [a, b]) assert.equal(Boolean(r.store.state.threads[id]), gone.includes(id));
    await r.store.close();
  });

test('a delete is refused when its folders’ new names can’t be synced, and they have their own again', async (t) => {
  const r = await two();
  const ids = r.rooms.map((x) => x.thread.id).sort();
  const real = fs.fsyncSync;
  const restore = () => {
    fs.fsyncSync = real;
    syncBuiltinESMExports();
  };
  t.after(restore);
  fs.fsyncSync = () => {
    throw Object.assign(new Error('i/o error'), { code: 'EIO' });
  };
  syncBuiltinESMExports();
  assert.throws(() => deleteProject(r.rt, 'p2'), /^Error: Review files can’t be set aside \(EIO\), so this project wasn’t deleted/);
  restore();
  assert.deepEqual(await r.folders(), ids);
  assert.ok(ids.every((id) => r.store.state.threads[id]));
  await r.store.close();
});

// The delete would be in memory alone, and come back at the next start, so the folders don’t change either.
const UNSAVED = /** @type {Record<string, (store: Store) => Promise<void> | void>} */ ({
  'can’t be written': (store) => fail(store, Object.assign(new Error('i/o error'), { code: 'EIO' })),
  'is closing': (store) => store.close(),
});
for (const [name, unsaved] of Object.entries(UNSAVED))
  test(`a delete is refused when the event log ${name}, and its folders have their own names again`, async () => {
    const r = await two();
    const ids = r.rooms.map((x) => x.thread.id).sort();
    const before = JSON.stringify(r.store.state);
    const closed = unsaved(r.store);
    assert.throws(() => deleteProject(r.rt, 'p2'), /^Error: Review files can’t be set aside \(.+\), so this project wasn’t deleted, and nothing changed/);
    assert.equal(JSON.stringify(r.store.state), before, 'nothing changed');
    assert.deepEqual(await r.folders(), ids);
    await closed;
    await r.store.close();
  });

test('a delete that stops halfway leaves what’s still there its review files, and they go with it later', async () => {
  const r = await two();
  const [a, b] = r.rooms.map((x) => x.thread.id);
  const real = r.rt.deleteThread.bind(r.rt);
  r.rt.deleteThread = (/** @type {string} */ id) => {
    if (id === b) throw new Error('a fault of another kind');
    return real(id);
  };
  assert.throws(() => deleteProject(r.rt, 'p2'), /a fault of another kind/);
  await r.left([b]);
  assert.equal(await r.textOf(b), 'The first text.');
  assert.deepEqual(
    [a, b].map((id) => Boolean(r.store.state.threads[id])),
    [false, true],
  );
  r.rt.deleteThread = real;
  deleteProject(r.rt, 'p2');
  await r.left([]);
  await r.store.close();
});

test('a folder that’s still set aside gets its name back when its review next writes there, so there’s never a second one', async () => {
  const r = await two();
  const [a] = r.rooms.map((x) => x.thread.id);
  for (const name of ['it_new.texts', 'it_new.jsonl']) {
    fs.renameSync(r.at(a), r.at(`${a}.erased`));
    const path = /** @type {string} */ (reviewFolder(r.store, a, name));
    madeFolder(name.endsWith('.jsonl') ? join(path, '..') : path);
    assert.equal(await r.textOf(a), 'The first text.');
    assert.equal((await r.folders()).includes(`${a}.erased`), false);
    await rm(path, { recursive: true, force: true });
  }
  await r.store.close();
});
