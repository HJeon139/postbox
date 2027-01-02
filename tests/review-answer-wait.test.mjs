// #2602: what a person’s answer to a review waits on. It’s accepted once its journal lines and, for a new journal, the
// folders that name it are synced, in the review’s own queue, so a slow disk holds it (designs/architecture/review-threads.md,
// “A write”). These tests measure that wait with slow syncs, and hold that nothing cut from it lets an answer be
// accepted before what it needs on the disk is synced.

import assert from 'node:assert/strict';
import fsp, { cp } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { asideRemoved } from '../server/review-folders.mjs';
import { Store } from '../server/store.mjs';
import { heldTurns, room as requiredRoom } from './review-required-fixture.mjs';
import { deferred, handleWith } from './store-jsonl-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const SYNC = 150;
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const inReviews = (/** @type {string} */ path) => /[/\\]reviews([/\\]|$)/.test(path);
const eio = (/** @type {string} */ what) => Object.assign(new Error(`${what} failed`), { code: 'EIO' });

/**
 * A room on disk whose review journal and folders sync slowly: each sync waits for `pause` if it’s set, else SYNC ms,
 * and fails if `fail` names it. Each that ends is noted, with when it began and ended. The journal is opened through
 * the store’s io, and its folders through node:fs/promises, as server/review-folders.mjs opens them.
 */
async function slowRoom() {
  const dir = tempDir('pb-review-wait-');
  /** @type {{ what: string, from: number, to: number }[]} */
  const syncs = [];
  const control = {
    /** @type {Promise<void> | null} */ pause: null,
    /** @type {((what: string) => boolean) | null} */ fail: null,
    running: 0,
    /** @type {Record<string, number>} */ active: { journal: 0, folder: 0 },
  };
  const slow = (/** @type {any} */ handle, /** @type {string} */ what) =>
    handleWith(handle, {
      sync: async () => {
        const from = performance.now();
        control.running++;
        control.active[what]++;
        try {
          if (control.fail?.(what)) throw eio(`the ${what}’s sync`);
          await (control.pause ?? sleep(SYNC));
          await handle.sync();
          syncs.push({ what, from, to: performance.now() });
        } finally {
          control.running--;
          control.active[what]--;
        }
      },
    });
  const realOpen = fsp.open;
  fsp.open = /** @type {any} */ (
    async (/** @type {any} */ path, /** @type {any} */ flags, /** @type {any} */ mode) => {
      const handle = await realOpen(path, flags, mode);
      return flags === 'r' && (path === dir || inReviews(String(path))) ? slow(handle, 'folder') : handle;
    }
  );
  syncBuiltinESMExports();
  const restore = () => {
    fsp.open = realOpen;
    syncBuiltinESMExports();
  };
  const journalOpen = async (/** @type {any} */ path, /** @type {any[]} */ ...rest) => {
    const handle = await realOpen(path, ...rest);
    return String(path).endsWith('.jsonl') && inReviews(String(path)) ? slow(handle, 'journal') : handle;
  };
  const store = await new Store(dir, { io: { ...fsp, open: /** @type {any} */ (journalOpen) } }).load();
  const s = requiredRoom({ store });
  /** When the event that names the journal’s new bytes was heard, each time. @type {number[]} */
  const named = [];
  store.subscribe((/** @type {any} */ ev) => ev?.type === 'item.patch' && ev.data.patch?.review && named.push(performance.now()));
  /** The person’s answer with one comment, and how long it took to be accepted. @param {string} text */
  const answer = async (text) => {
    const from = performance.now();
    await answerIn(s.rt, s.t.id, s.item().id, text);
    return performance.now() - from;
  };
  const said = () => saidIn(s.rt, s.t.id, s.item().id);
  return { ...s, dir, syncs, control, named, answer, said, restore };
}

/** The words of a review’s comments, in the order they were sent. @param {any} rt @param {string} threadId @param {string} itemId */
const saidIn = (rt, threadId, itemId) =>
  rt.apps.reviews.read(threadId, itemId, async (/** @type {any} */ book) =>
    [...(await rt.apps.reviews.all(book)).comments.values()].flat().map((/** @type {any} */ c) => c.text),
  );

/** The person’s answer with one comment. @param {any} rt @param {string} threadId @param {string} itemId @param {string} text */
const answerIn = (rt, threadId, itemId, text) =>
  rt.act(threadId, itemId, 'submit', { verdict: 'comment', comments: [{ line: 3, text }] }, rt.store.item(threadId, itemId).revision ?? 1, null);

/** Postbox started again on a data folder, as after a crash or a stop. @param {string} dir */
async function restarted(dir) {
  const store = await new Store(dir).load();
  return { store, ...heldTurns(store) };
}

/** @typedef {Awaited<ReturnType<typeof slowRoom>>} Slow */

/** Ends a room’s turns, closes its store and puts fs back. @param {Slow} s */
async function closed(s) {
  await s.done();
  await s.store.close();
  s.restore();
}

/** A room whose review already has a journal, with its syncs noted from here on. */
async function journaled() {
  const s = await slowRoom();
  await s.answer('Why first?');
  s.syncs.length = 0;
  s.named.length = 0;
  return s;
}

/** Holds every sync until the returned function lets them go. @param {Slow} s */
function held(s) {
  const gate = deferred();
  s.control.pause = /** @type {Promise<void>} */ (gate.promise);
  return () => {
    s.control.pause = null;
    gate.resolve(undefined);
  };
}

/** Waits until the journal’s sync is running, its bytes written, as a second answer or a delete would find it. @param {Slow} s */
async function syncing(s) {
  for (let i = 0; i < 200 && !s.control.active.journal; i++) await sleep(5);
  assert.ok(s.control.active.journal, 'the journal’s sync is running');
}

test('#2602 an answer to a review is accepted, and its event heard, only once its journal’s sync ends', async (t) => {
  const s = await journaled();
  t.after(() => s.restore());
  const ms = await s.answer('And why then?');
  t.diagnostic(`one answer, journal sync ${SYNC} ms: accepted after ${Math.round(ms)} ms`);
  assert.deepEqual(
    s.syncs.map((x) => x.what),
    ['journal'],
  );
  assert.ok(ms >= SYNC, `accepted after ${Math.round(ms)} ms`);
  assert.ok(s.named[0] >= s.syncs[0].to, 'the event came after the sync');
  await closed(s);
});

test('#2602 three answers sent together to one review are each accepted after a journal sync of its own', async (t) => {
  const s = await journaled();
  t.after(() => s.restore());
  const from = performance.now();
  const when = await Promise.all(['One?', 'Two?', 'Three?'].map((text) => s.answer(text).then(() => performance.now() - from)));
  t.diagnostic(`three answers, journal sync ${SYNC} ms: accepted after ${when.map(Math.round).join(', ')} ms`);
  assert.equal(s.named.length, 3);
  assert.ok(
    s.named.every((at, i) => s.syncs[i] && at >= s.syncs[i].to),
    'each event after a sync that ended before it',
  );
  assert.deepEqual(await s.said(), ['Why first?', 'One?', 'Two?', 'Three?']);
  await closed(s);
});

test('#2602 a review’s first answer syncs its journal and the folders that name it side by side, all before it’s accepted', async (t) => {
  const s = await slowRoom();
  t.after(() => s.restore());
  const ms = await s.answer('Why first?');
  const folders = s.syncs.filter((x) => x.what === 'folder').length;
  t.diagnostic(`first answer, each sync ${SYNC} ms: ${s.syncs.length} syncs (${folders} of folders), accepted after ${Math.round(ms)} ms`);
  assert.equal(folders, 3, 'its folder, reviews/ and the data folder');
  assert.equal(s.syncs.filter((x) => x.what === 'journal').length, 1);
  assert.ok(
    s.syncs.every((x) => x.to <= s.named[0]),
    'every sync ended before the event',
  );
  // Side by side: one moment when all four were running. A time bound reads a slow runner as syncs one after another.
  const lastStart = Math.max(...s.syncs.map((x) => x.from));
  const firstEnd = Math.min(...s.syncs.map((x) => x.to));
  assert.ok(lastStart < firstEnd, `the last sync began ${Math.round(lastStart - firstEnd)} ms after the first ended`);
  await closed(s);
});

for (const failing of ['folder', 'journal'])
  test(`#2602 a first answer whose ${failing}’s sync fails is refused once every sync has ended, with nothing named, and the next is taken`, async (t) => {
    const s = await slowRoom();
    t.after(() => s.restore());
    // The one that fails ends at once; the others run their whole SYNC.
    s.control.fail = (what) => what === failing;
    const real = s.control;
    let runningAtRefusal = -1;
    await assert.rejects(
      s.answer('Why first?').finally(() => {
        runningAtRefusal = real.running;
      }),
      { status: 503, message: /couldn’t write this review’s comments \(EIO\)/ },
    );
    assert.equal(runningAtRefusal, 0, 'no sync was still running when the answer was refused');
    assert.deepEqual([s.item().review, s.item().answer, s.named.length], [undefined, undefined, 0], 'nothing named');
    s.control.fail = null;
    s.syncs.length = 0;
    await s.answer('Why first, again?');
    assert.equal(s.syncs.filter((x) => x.what === 'folder').length, 3, 'every folder is synced again');
    assert.deepEqual(await s.said(), ['Why first, again?']);
    await closed(s);
  });

test('#2602 a crash while a first answer’s syncs run leaves its bytes unnamed: the review reads as before and takes the next', async (t) => {
  const s = await slowRoom();
  t.after(() => s.restore());
  const go = held(s);
  const answered = s.answer('Why first?');
  await syncing(s);
  // What the disk may hold after a crash here: the lines written, nothing named.
  const copy = tempDir('pb-review-wait-crash-');
  await cp(s.dir, copy, { recursive: true });
  await fsp.rm(`${copy}/store.lock`); // its process is gone after a crash
  const journal = `${copy}/reviews/${s.t.id}/${s.item().id}.jsonl`;
  assert.ok((await fsp.stat(journal)).size > 0, 'the lines are in the journal');
  go();
  await answered;
  await closed(s);
  const { store, rt } = await restarted(copy);
  const { review, answer } = store.item(s.t.id, s.item().id);
  assert.deepEqual([review, answer], [undefined, undefined], 'no answer, and no journal named');
  await answerIn(rt, s.t.id, s.item().id, 'After the crash.');
  assert.deepEqual(await saidIn(rt, s.t.id, s.item().id), ['After the crash.']);
  await rt.apps.reviews.settled();
  await store.close();
});

test('#2602 a second answer sent while the first’s syncs run waits its turn, and both are in, in order', async (t) => {
  const s = await slowRoom();
  t.after(() => s.restore());
  const go = held(s);
  const first = s.answer('Why first?');
  await syncing(s);
  const second = s.answer('And then?');
  await sleep(20);
  assert.equal(s.named.length, 0, 'neither is in while the syncs run');
  go();
  await Promise.all([first, second]);
  assert.deepEqual(await s.said(), ['Why first?', 'And then?']);
  await closed(s);
});

test('#2602 a conversation deleted while its review’s first answer syncs takes none of it, and leaves no folder', async (t) => {
  const s = await slowRoom();
  t.after(() => s.restore());
  const go = held(s);
  const answered = s.answer('Why first?');
  await syncing(s);
  s.rt.deleteThread(s.t.id);
  go();
  await assert.rejects(answered, { status: 503 });
  assert.equal(s.named.length, 0, 'nothing named');
  await asideRemoved(s.store);
  assert.deepEqual(await fsp.readdir(`${s.dir}/reviews`), [], 'nothing of the deleted conversation is left');
  await closed(s);
});

test('#2602 Postbox stopping while an answer syncs waits for it, and the answer is there at the next start', async (t) => {
  const s = await slowRoom();
  t.after(() => s.restore());
  const go = held(s);
  const answered = s.answer('Why first?');
  await syncing(s);
  let settled = false;
  const stopping = s.rt.apps.reviews.settled().then(() => {
    settled = true;
  });
  await sleep(20);
  assert.equal(settled, false, 'the stop waits for the answer’s syncs');
  go();
  await Promise.all([answered, stopping]);
  await closed(s);
  const { store, rt } = await restarted(s.dir);
  assert.deepEqual(await saidIn(rt, s.t.id, s.item().id), ['Why first?']);
  await store.close();
});
