// Postbox killed, or the power cut, before and after every write and sync of a room whose review’s comments move to
// their journal and go on there (#2217, designs/review-cases.md, rows 7.2 to 7.4): opened again, the review is as some act
// left it, whole, with the wakes that act made and no other, and it takes the next comment.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { moveReviews } from '../server/review-pass.mjs';
import { wholeReview } from '../server/review-whole.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { Disk } from './review-store-disk.mjs';
import { random } from './review-true-lines.mjs';
import { tempDir } from './temp-dirs.mjs';

const CONTENT = ['# Plan', '', 'We index first.', 'Then we cache.', 'Last line.'].join('\n');
const PLAN = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: CONTENT };
const says = (/** @type {string} */ author, /** @type {string} */ text) => ({ author, text });
const OLD = [
  { id: 'critic-1', status: 'open', line: 3, comments: [says('@critic', 'Why first?'), says('@author', 'It’s faster.')] },
  { id: 'critic-2', status: 'resolved', line: 4, comments: [says('@critic', 'Which cache?')] },
  { id: 'you-1-1', status: 'addressed', line: 5, comments: [says('you', 'Last of what?')] },
  { id: 'old-1', status: 'outdated', line: 2, outdated: { revision: 1, excerpt: 'Gone.', row: 0 }, comments: [says('@critic', 'And this?')] },
];

/** A copy of a disk as it is if Postbox is killed now. @param {Disk} disk */
function killed(disk) {
  const copy = new Disk(random(1));
  for (const [path, { bytes }] of disk.files) if (!path.endsWith('store.lock')) copy.files.set(path, { bytes, synced: bytes, writes: [] });
  return copy;
}

/** Keeps two images of a disk around each write and sync: killed there, and the power cut there. @param {Disk} disk */
function watched(disk) {
  /** @type {[what: string, disk: Disk][]} */
  const images = [];
  const open = disk.open;
  disk.open = /** @type {any} */ (
    async (/** @type {string} */ path, /** @type {any} */ flags, /** @type {any} */ mode) => {
      const handle = /** @type {any} */ (await open(path, flags, mode));
      for (const op of ['write', 'sync']) {
        const real = handle[op];
        const keep = (/** @type {string} */ when) =>
          images.push(
            [`killed ${when} a ${op} of ${path.split('/').at(-1)}`, killed(disk)],
            [`the power cut ${when} a ${op} of ${path.split('/').at(-1)}`, disk.cut()],
          );
        handle[op] = async (/** @type {any[]} */ ...args) => {
          keep('before');
          const done = await real.apply(handle, args);
          keep('after');
          return done;
        };
      }
      return handle;
    }
  );
  return images;
}

/** A Postbox on a disk, whose agents say nothing. @param {string} dir @param {Disk} io */
async function postbox(dir, io) {
  const store = await new Store(dir, { io: /** @type {any} */ (io), snapshotEvery: Number.POSITIVE_INFINITY }).load();
  const mock = /** @type {any} */ ({ name: 'mock', async folderFor() {}, fork() {}, async deliver() {} });
  const config = { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, home: dir };
  return { store, rt: new Runtime({ store, adapters: new AdapterRegistry().register(mock), config }) };
}

/** The review and the wakes it made, as an act leaves them. @param {{ store: any, rt: any }} room @param {string} where @param {string} id */
async function standing({ store, rt }, where, id) {
  const { block, revision, closed, reviews, answer } = await wholeReview(rt.apps.reviews, where, id);
  const entries = Object.values(store.state.inbox).flat();
  return {
    threads: block.threads,
    revision,
    closed: closed?.by,
    verdicts: (reviews ?? []).map((/** @type {any} */ r) => [r.handle ?? 'you', r.verdict, r.revision]),
    answered: answer?.at,
    wakes: entries
      .filter((/** @type {any} */ e) => ['review', 'rereview', 'answer'].includes(e.source) || e.about?.itemId === id)
      .map((/** @type {any} */ e) => `${e.source} ${e.message?.event?.action ?? e.about?.status}`),
  };
}

/** A room on a disk that keeps its images, with a review as an older Postbox kept one. */
async function oldRoom() {
  const dir = tempDir('pb-review-kill-');
  const disk = new Disk(random(7));
  const images = watched(disk);
  const room = await postbox(dir, disk);
  const { store, rt } = room;
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const personaIds = ['author', 'critic'].map((handle) => rt.createPersona({ handle }).id);
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds });
  const [author, critic] = ['author', 'critic'].map((h) => arrange.agentIn(rt, t.id, h).id);
  assert.equal(rt.toolsFor(author).show_block({ block: PLAN }).ok, true);
  const { id } = store.items(t.id).find((/** @type {any} */ i) => i.kind === 'block');
  arrange.setItem(rt, t.id, id, { revision: 2, past: [{ revision: 1, at: 1, threads: [{ id: 'old-1', line: 2 }] }], block: { ...PLAN, threads: OLD } });
  const idle = async () => {
    for (let quiet = 0; quiet < 5; ) {
      await new Promise((ok) => setImmediate(ok));
      quiet = arrange.liveTurns(rt) || store.running || store.queue.length ? 0 : quiet + 1;
    }
  };
  await idle();
  await store.commit([{ type: 'settings', data: { theme: 'system' } }]); // what’s there so far is on the disk
  images.length = 0;
  return { dir, disk, images, store, rt, where: t.id, id, author, critic, idle };
}

/** The move, and each kind of change after it. @param {Awaited<ReturnType<typeof oldRoom>>} room @returns {(() => Promise<any>)[]} */
function actsOn({ rt, store, where, id, author, critic }) {
  const done = async (/** @type {Promise<any>} */ call) => {
    const r = await call;
    assert.equal(r?.ok ?? true, true, r?.message);
  };
  const review = (/** @type {any} */ args) =>
    done(rt.toolsFor(critic).review_block({ blockId: 'plan', revision: store.pending.item(where, id).revision, ...args }));
  const update = (/** @type {any} */ block) => done(rt.toolsFor(author).update_block({ block }));
  const person = (/** @type {string} */ action, /** @type {any} */ values) => done(rt.act(where, id, action, values));
  const REVISED = CONTENT.replace('Then we cache.', 'We cache it all.');
  return [
    () => moveReviews(rt),
    () =>
      review({
        comments: [
          { line: 3, text: 'Still: why?' },
          { threadId: 'critic-2', text: 'And where?' },
        ],
        verdict: 'request_changes',
      }),
    () => person('submit', { verdict: 'comment', comments: [{ line: 1, text: 'A better title.' }] }),
    () => update({ id: 'plan', threads: [{ id: 'critic-1', status: 'resolved', comments: [{ text: 'See line 3.' }] }] }),
    () => person('@correct', { threadId: 'you-2-1', text: 'A shorter title.' }),
    () => person('@status', { threadId: 'critic-1', status: 'open' }),
    () => update({ ...PLAN, content: REVISED, previous: CONTENT, threads: [{ id: 'you-2-1', status: 'resolved' }] }),
    () =>
      person('submit', {
        verdict: 'approve',
        comments: [],
        settles: [
          { id: 'you-1-1', comments: 1 },
          { id: 'you-2-1', comments: 2 },
        ],
      }),
    () => review({ resolve: ['critic-1'], verdict: 'approve' }),
    () => person('dismiss', {}),
  ];
}

/** Plays them: how the review stood after each, and the images with the act each was taken in. @param {Awaited<ReturnType<typeof oldRoom>>} room */
async function played(room) {
  const { where, id, images, disk, store, idle } = room;
  const acts = actsOn(room);
  const states = [await standing(room, where, id)];
  /** Which act each image was taken in: a kill there leaves it, or the one before. @type {number[]} */
  const during = [];
  for (const act of acts) {
    await act();
    states.push(await standing(room, where, id));
    await idle();
    while (during.length < images.length) during.push(states.length - 1);
  }
  images.push(['killed at the end', killed(disk)]);
  during.push(acts.length);
  const taken = images.splice(0);
  await store.close();
  assert.deepEqual(new Set(states.map((s) => JSON.stringify(s))).size, states.length - 1, 'each act but the move changes the review, so one lost would show');
  return { states, taken, during };
}

test('7.2, 7.3, 7.4 a room killed at any write of its review’s move and the changes after it opens with the review as one act left it', async () => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  const room = await oldRoom();
  const { dir, where, id } = room;
  const { states, taken, during } = await played(room);
  const left = new Set();
  for (const [i, [what, at]] of taken.entries()) {
    const why = `${what}, in act ${during[i]} of ${states.length - 1}`;
    let again = await postbox(dir, at);
    const now = await standing(again, where, id).catch((e) => assert.fail(`${why}: ${e.message}`));
    const as = states.findLastIndex((s, k) => k <= during[i] && JSON.stringify(s) === JSON.stringify(now));
    // A change is as durable as a message: a power cut can take the last few, and a kill none.
    assert.ok(as >= (what.startsWith('killed') ? during[i] - 1 : 0), `${why}: it’s as no act left it, but ${JSON.stringify(now, null, 1)}`);
    left.add(as);
    const it = again.store.item(where, id);
    if (it.review) assert.deepEqual([it.review.lost, it.block.threads, it.past[0].threads], [0, undefined, undefined], why);
    if (it.closed) continue;
    // What was written past the last change that counts is written over.
    await again.rt.act(where, id, 'submit', { verdict: 'comment', comments: [{ line: 1, text: 'One more.' }] });
    const more = await standing(again, where, id);
    await again.store.close();
    again = await postbox(dir, at);
    assert.deepEqual(await standing(again, where, id), more, `${why}: and after one more comment`);
    assert.deepEqual([more.threads.length, again.store.item(where, id).review.lost], [now.threads.length + 1, 0], why);
  }
  Object.assign(console, { warn, error });
  assert.deepEqual(
    [...left].sort((a, b) => a - b),
    Array.from(states.keys()).slice(1),
    'an image was left by every act',
  );
  assert.ok(taken.length > 150, `${taken.length} images`);
});
