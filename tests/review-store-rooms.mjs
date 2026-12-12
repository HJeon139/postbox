// Random rooms for the review store (row 5.1 of designs/review-cases.md): changes sent without waiting for each other,
// other commits under way, writes and syncs that fail, Retry, and the power cut at any point, each held against a plain
// list of threads after every step. tests/review-store-crash.test.mjs runs the same 1,000 each time. For fresh ones,
// which print the seed of one that fails:
//
//   node tests/review-store-rooms.mjs 10000        rooms, from a random seed
//   node tests/review-store-rooms.mjs 1 <seed>     one again

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isOpen } from '../server/review-index.mjs';
import { sentComments } from '../server/review-pages.mjs';
import { ReviewStore } from '../server/review-store.mjs';
import { Store } from '../server/store.mjs';
import { Disk, turn } from './review-store-disk.mjs';
import { AT, everything, lost, room, walk } from './review-store-fixture.mjs';
import { random } from './seeded-random.mjs';
import { tempDir } from './temp-dirs.mjs';

/** The plain list: each thread with its words, when it last opened or finished, and what each change said. */
const empty = () => ({ threads: /** @type {any[]} */ ([]), revision: 1, sends: /** @type {{ v: number, words: string[] }[]} */ ([]), clock: 0 });

/** Makes one random change of the list, and gives the journal’s lines for it. @param {any} list @param {number} v @param {(m: number) => number} draw */
function step(list, v, draw) {
  const pick = (/** @type {any[]} */ from) => from[draw(from.length)];
  const set = (/** @type {any} */ t, /** @type {any} */ change) => {
    const { s = t.status, p = t.place, on = t.on, x = t.old } = change;
    if (isOpen(s) !== isOpen(t.status) || (s === 'deleted' && t.status !== s)) t.at = ++list.clock;
    Object.assign(t, { status: s, place: p, on, old: x });
    return [t.id, change];
  };
  /** @type {any[]} */
  const lines = [];
  const what = draw(10);
  const t = pick(list.threads);
  const changed = (/** @type {any[]} */ ch) => ch.length && lines.push({ k: 's', r: list.revision, ch });
  const says = (/** @type {any} */ thread, /** @type {any} */ first = {}) => {
    const line = { k: 'c', t: thread.id, a: pick(['@author', '@critic', 'you']), x: `${v}.${lines.length} ${'é'.repeat(draw(40))}`, ...first };
    thread.comments.push(line.x);
    lines.push(line);
    return line;
  };
  if (!t || what < 3)
    for (let n = 1 + draw(4); n > 0; n--) {
      const place = { line: 1 + draw(50) };
      const thread = { id: `t${v}-${n}`, status: 'open', started: list.revision, place, on: list.revision, old: null, at: ++list.clock, comments: [] };
      thread.by = says(thread, { p: place, on: list.revision }).a;
      list.threads.push(thread);
    }
  else if (what < 6 && t.status !== 'deleted') {
    says(t);
    if (!isOpen(t.status)) changed([set(t, { s: 'open', ...pick([{ p: { line: 1 + draw(50) }, on: list.revision, x: null }, {}]) })]);
  } else if (what < 7 && t.status !== 'deleted') changed([set(t, { s: 'deleted', on: list.revision, x: [`old ${v}`, draw(3)] })]);
  else if (what < 9 && isOpen(t.status))
    changed([set(t, pick([{ s: 'addressed' }, { s: 'open' }, { s: 'resolved', on: list.revision, x: [`old ${v}`, draw(3)] }]))]);
  else if (what === 9) {
    list.revision++;
    lines.push({ k: 'r', r: list.revision, kept: [[1, 1, draw(50)]] });
    const moves = () => (draw(3) ? { p: { line: 1 + draw(50) }, on: list.revision } : { s: 'outdated', on: list.revision - 1, x: [`old ${v}`, draw(3)] });
    changed(list.threads.filter((/** @type {any} */ u) => isOpen(u.status)).map((/** @type {any} */ u) => set(u, moves())));
  }
  if (lines.length) list.sends.push({ v, words: lines.filter((l) => l.k === 'c').map((l) => l.x) });
  return lines;
}

/** What the pages should say of a list. @param {any} list */
function pagesOf(list) {
  const newest = list.threads.toSorted((/** @type {any} */ a, /** @type {any} */ b) => b.at - a.at);
  const shown = ({ at: _at, ...t }) => ({ ...t, count: t.comments.length, ...(t.status === 'deleted' ? { comments: [], old: null } : {}) });
  const finished = Array.from({ length: list.revision }, (_v, i) =>
    newest.filter((/** @type {any} */ t) => !isOpen(t.status) && t.started === i + 1).map(shown),
  );
  return { open: newest.filter((/** @type {any} */ t) => isOpen(t.status)).map(shown), finished };
}

/** A room in progress: its store on a disk in memory, and the plain list as each change left it. */
class RandomRoom {
  tally = { changes: 0, refused: 0, retries: 0, cuts: 0, undone: 0 };
  /** Each change’s list, by the number its event carries, and the bytes of the journal it fills. */
  lists = new Map([[0, empty()]]);
  bytes = new Map();
  v = 0;
  safe = 0; // the last change known to be on the disk

  /** @param {number} seed @param {string} dir */
  constructor(seed, dir) {
    this.seed = seed;
    this.dir = dir;
    this.draw = random(seed);
    this.disk = new Disk(this.draw);
    this.snapshotEvery = 5 + this.draw(40);
  }

  get now() {
    return this.store.pending.item(...AT).v;
  }

  async open() {
    const { store, reviews } = await room(this.dir, { io: this.disk, snapshotEvery: this.snapshotEvery });
    Object.assign(this, { store, reviews });
  }

  /** Sends a change without waiting for it. */
  send = () => {
    const { store } = this;
    const n = ++this.v;
    let taken = false;
    this.tally.changes++;
    const decide = (/** @type {any} */ { item }) => {
      const list = structuredClone(this.lists.get(item.v));
      const lines = step(list, n, this.draw);
      const sent = () => {
        assert.ok(store.writable, `seed ${this.seed}: a change was taken while the store was closed`);
        taken = true;
        this.lists.set(n, list);
      };
      return lines.length ? { lines, patch: { v: n }, sent } : null;
    };
    return this.reviews.change(...AT, decide).then(
      (/** @type {any} */ at) => this.bytes.set(n, at),
      (/** @type {Error} */ e) => {
        assert.match(e.message, /^Nothing was changed/);
        assert.equal(taken, false, `seed ${this.seed}: a change was refused after it was taken`);
        this.tally.refused++;
      },
    );
  };

  /** Holds the pages to the plain list, and nothing on the disk to be lost. @param {string} when */
  async same(when) {
    const why = `seed ${this.seed}, ${when}`;
    const list = this.lists.get(this.now);
    assert.ok(this.now >= this.safe, `${why}: a change on the disk was lost`);
    assert.equal(await lost(this.reviews), 0, why);
    assert.deepEqual(await everything(this.reviews, list.revision), pagesOf(list), why);
    for (const { v, words } of list.sends) {
      if (!this.bytes.has(v)) continue; // the power went before it was told where
      const sent = await walk(this.reviews, (ix, after) => sentComments(ix, this.bytes.get(v), { after }));
      assert.deepEqual(
        sent.map((c) => c.text),
        words,
        why,
      );
    }
  }

  failSomewhere() {
    const pick = (/** @type {any[]} */ from) => from[this.draw(from.length)];
    this.disk.fault = { on: pick(['log', 'journal']), op: pick(['write', 'sync']), landed: pick(['none', 'half', 'all']) };
  }

  async retry() {
    this.disk.fault = null;
    await this.store.reload();
    this.tally.retries++;
  }

  /** A few changes at once, perhaps with a commit under way or a fault, then Retry if the store closed, or a flush. */
  async step() {
    const { draw, store } = this;
    const going = Array.from({ length: 1 + draw(3) }, this.send);
    if (!draw(4)) store.commit([{ type: 'item.patch', data: { threadId: 'th', id: 'other', patch: { n: this.v } } }]).catch(() => {}); // a fault’s
    if (!draw(6)) this.failSomewhere();
    if (draw(2)) await turn();
    if (!store.writable && draw(2)) await this.retry(); // with changes still under way
    await Promise.all(going);
    await this.same('after a step');
    if (store.writable && !draw(4)) {
      const flushed = await store.flush().then(
        () => true,
        () => false,
      );
      if (flushed) this.safe = this.now;
    }
    if (store.writable) return;
    await this.retry();
    await this.same('after a Retry');
  }

  /** The power goes, with changes under way, and Postbox starts again on what the disk kept. */
  async cut() {
    const going = [this.send(), this.send()];
    for (let n = this.draw(12); n > 0; n--) await turn();
    this.disk = this.disk.cut();
    const before = this.now;
    await Promise.all(going); // on the disk that’s gone
    this.store = await new Store(this.dir, { io: /** @type {any} */ (this.disk), snapshotEvery: this.snapshotEvery }).load();
    this.reviews = new ReviewStore(this.store);
    this.tally.cuts++;
    if (this.now < before) this.tally.undone++;
    await this.same('after a power cut');
    this.safe = this.now;
  }
}

/** One room, from its seed. @param {number} seed @param {string} dir */
async function randomRoom(seed, dir) {
  const r = new RandomRoom(seed, dir);
  await r.open();
  for (let life = 0; life < 3; life++) {
    for (let n = 2 + r.draw(6); n > 0; n--) await r.step();
    await r.cut();
  }
  await r.store.close();
  return r.tally;
}

/** Many rooms, and how much happened in them. @param {number} rooms @param {(i: number) => number} seedOf */
export async function randomRooms(rooms, seedOf) {
  const dir = tempDir('pb-review-rooms-');
  // The files are in memory. Only the review’s folder is real, and syncing it thousands of times holds nothing here.
  const { fsyncSync } = fs;
  fs.fsyncSync = () => {};
  syncBuiltinESMExports();
  /** @type {Record<string, number>} */
  const all = {};
  try {
    let i = 0;
    const lane = async () => {
      while (i < rooms) for (const [k, n] of Object.entries(await randomRoom(seedOf(i++), dir))) all[k] = (all[k] ?? 0) + n;
    };
    await Promise.all(Array.from({ length: 50 }, lane)); // the store’s own timers let others run
  } finally {
    fs.fsyncSync = fsyncSync;
    syncBuiltinESMExports();
  }
  return all;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.warn = console.error = () => {}; // the store says each fault
  const first = Number(process.argv[3] ?? Math.floor(Math.random() * 2 ** 31));
  const rooms = Number(process.argv[2] ?? 1000);
  console.log(`${rooms} rooms, from seed ${first}`);
  console.log('All equal to a plain list:', await randomRooms(rooms, (i) => first + i));
}
