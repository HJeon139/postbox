// #2602: what a review keeps on the disk, its comments’ journal and the text of each revision it replaces, is synced
// before the event that names it, and without holding up the rest of Postbox. A synchronous fsync stops the server’s
// one thread for as long as the disk takes, and a busy disk took seconds: every conversation, request and stream waited.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp, { readdir } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { asideRemoved } from '../server/review-folders.mjs';
import { keepTextAhead, servedRevision } from '../server/review-revisions.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { reviewIn } from './review-item.mjs';
import { setup } from './stop-reply-fixture.mjs';
import { handleWith } from './store-jsonl-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const DRAFT = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown' };
const TEXTS = ['One.\nTwo.', 'New.\nOne.\nTwo.', 'New.\nOne.\nTwo, done.'];

/** Counts the synchronous fsyncs made while `run` does, as the modules that imported fsyncSync see it. @param {() => Promise<void>} run */
async function syncFsyncs(run) {
  const real = fs.fsyncSync;
  let calls = 0;
  fs.fsyncSync = (fd) => {
    calls++;
    return real(fd);
  };
  syncBuiltinESMExports();
  try {
    await run();
  } finally {
    fs.fsyncSync = real;
    syncBuiltinESMExports();
  }
  return calls;
}

test('#2602 a review’s comments and the texts its revisions replace are synced without a synchronous fsync', async () => {
  const store = await new Store(await tempDir('pb-review-sync-')).load();
  const { rt } = await setup(async () => {}, store);
  const critic = rt.createPersona({ handle: 'critic', backend: 'claude-code' });
  const thread = rt.createThread({ projectId: 'p1', title: 'Plan', personaIds: [arrange.persona(rt, 'researcher').id, critic.id] });
  const author = rt.toolsFor(arrange.agentIn(rt, thread.id, 'researcher').id);
  const reviewer = rt.toolsFor(arrange.agentIn(rt, thread.id, 'critic').id);
  const item = () => reviewIn(rt, thread.id, 'plan', store.pending.items(thread.id));
  const calls = await syncFsyncs(async () => {
    assert.equal(author.show_block({ block: { ...DRAFT, content: TEXTS[0] } }).ok, true);
    const said = await reviewer.review_block({ blockId: 'plan', revision: 1, comments: [{ line: 2, text: 'Why two?' }] });
    assert.equal(said.ok, true, said.message);
    for (const content of TEXTS.slice(1)) {
      const r = await author.update_block({ block: { ...DRAFT, content, threads: item().block.threads } });
      assert.equal(r.ok, true, r.message);
    }
  });
  assert.equal(item().revision, 3);
  const text = async (/** @type {number} */ n) => (await servedRevision(store, thread.id, item().id, String(n)))?.bytes.toString();
  assert.deepEqual([await text(1), await text(2)], TEXTS.slice(0, 2), 'each replaced text is kept');
  assert.equal(calls, 0, 'no fsync held up the server’s thread');
  await store.close();
});

/** A conversation on disk with a review shown, and its author’s and reviewer’s tools. */
async function room() {
  const store = await new Store(await tempDir('pb-review-sync-')).load();
  const { rt } = await setup(async () => {}, store);
  const critic = rt.createPersona({ handle: 'critic', backend: 'claude-code' });
  const thread = rt.createThread({ projectId: 'p1', title: 'Plan', personaIds: [arrange.persona(rt, 'researcher').id, critic.id] });
  const author = rt.toolsFor(arrange.agentIn(rt, thread.id, 'researcher').id);
  assert.equal(author.show_block({ block: { ...DRAFT, content: TEXTS[0] } }).ok, true);
  const revise = (/** @type {string} */ content) => author.update_block({ block: { ...DRAFT, content } });
  return { store, rt, thread, revise };
}

test('#2602 a text written ahead is synced, and its folder, before the event that names it', async (t) => {
  const { store, rt, thread, revise } = await room();
  /** @type {string[]} */
  const order = [];
  const real = fsp.open;
  fsp.open = /** @type {any} */ (
    async (/** @type {any} */ p, /** @type {any} */ flags, /** @type {any} */ mode) => {
      const handle = await real(p, flags, mode);
      // A text’s draft is opened 'wx', and a folder 'r' to be synced.
      if (flags !== 'wx' && flags !== 'r') return handle;
      const what = flags === 'wx' ? 'the text' : String(p);
      return handleWith(handle, { sync: () => handle.sync().then(() => order.push(what)) });
    }
  );
  syncBuiltinESMExports();
  t.after(() => {
    fsp.open = real;
    syncBuiltinESMExports();
  });
  const off = store.subscribe((/** @type {any} */ ev) => ev?.type === 'item.patch' && ev.data.patch?.past && order.push('the event'));
  const r = await revise(TEXTS[1]);
  off();
  assert.equal(r.ok, true, r.message);
  const texts = join(store.dir, 'reviews', thread.id, `${reviewIn(rt, thread.id, 'plan', store.pending.items(thread.id)).id}.texts`);
  assert.ok(order.includes('the text') && order.includes(texts), order.join(', '));
  assert.equal(order.at(-1), 'the event', `synced first: ${order.join(', ')}`);
  await store.close();
});

test('#2602 a review deleted before its text is written ahead gets none, and its folder stays gone', async () => {
  const { store, rt, thread, revise } = await room();
  assert.equal((await revise(TEXTS[1])).ok, true, 'the first text is kept, so the conversation has a folder');
  const item = reviewIn(rt, thread.id, 'plan', store.pending.items(thread.id));
  // Through update_block the rule refuses first, since the agent’s session went with the conversation; the guard is
  // what stops any other caller from naming the set-aside folder back.
  rt.deleteThread(thread.id);
  await keepTextAhead(store, thread.id, item);
  // The delete removes the folder it set aside once its own commit is synced, which a busy disk holds for seconds (#2617).
  await asideRemoved(store);
  assert.deepEqual(await readdir(join(store.dir, 'reviews')), [], 'nothing of the deleted conversation is left');
  await store.close();
});
