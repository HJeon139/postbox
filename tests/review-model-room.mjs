// The room a review's model plays in (review-model.mjs): a Postbox on disk with the author, two reviewers and the
// person's review, its turns, and the chances, held commits and restarts the play is made of.
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { reviewItem } from './review-item.mjs';
import { random } from './review-true-lines.mjs';
import { disk, handleWith } from './store-jsonl-fixture.mjs';

export const HANDLES = ['author', 'critic', 'perf'];
const FIRST = ['# Plan', '', 'We index first.', 'Then we cache.', 'Last line.'];
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

export class ModelRoom {
  /** @param {number} seed */
  constructor(seed) {
    this.r = random(seed);
    /** @type {string[]} the story, as it's told when an invariant breaks */
    this.story = [];
    /** @type {(() => void)[]} turns held open */
    this.turns = [];
    this.n = 0;
    /** @type {any[] | null} the threads as the author read them when its turn began, while it's live */
    this.copy = null;
    /** @type {any} the commit the disk is slow to take */
    this.held = null;
    /** @type {Promise<any>} the act under way, which the next waits for */
    this.acts = Promise.resolve();
    /** @type {Promise<void>[]} the person’s answers whose reply waits behind the held commit (#2602) */
    this.answering = [];
    /** @type {Promise<void> | null} the held commit let go, until it and the answers behind it land */
    this.landing = null;
    this.acting = false;
    /** Whose newest turn began while an act was being stored, which may settle what it's for. @type {Set<string>} */
    this.raced = new Set();
  }

  // ── Chance ──
  chance(/** @type {number} */ percent) {
    return this.r(100) < percent;
  }
  /** @template T @param {T[]} xs @returns {T} */
  pick(xs) {
    return xs[this.r(xs.length)];
  }
  /** Words no one said before. @param {string} by */
  words1(by) {
    return `<${by} ${++this.n}>`;
  }

  // ── The room as it is ──
  item() {
    const items = this.rt.store.pending.items(this.t.id);
    return reviewItem(
      this.rt,
      this.t.id,
      items.find((/** @type {any} */ i) => i.kind === 'block' && i.block.id === 'plan'),
    );
  }
  threads() {
    return this.item().block.threads ?? [];
  }
  lines() {
    return this.item().block.content.split('\n');
  }
  tools(/** @type {string} */ handle) {
    return this.rt.toolsFor(this.ids[handle]);
  }
  tell(/** @type {string} */ what) {
    this.story.push(what);
  }

  // ── Postbox ──
  async open() {
    this.dir = await fs.mkdtemp(join(tmpdir(), 'pb-review-model-'));
    await this.start();
    this.store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
    const personaIds = HANDLES.map((handle) => this.rt.createPersona({ handle }).id);
    this.t = this.rt.createThread({ projectId: 'p1', title: 'T', personaIds });
    this.ids = Object.fromEntries(HANDLES.map((h) => [h, arrange.agentIn(this.rt, this.t.id, h).id]));
    assert.equal(this.tools('author').show_block({ block: this.block({ threads: [] }) }).ok, true);
  }
  /** Its event file's sync waits while a commit is held. */
  async start() {
    const io = disk({
      open: async (/** @type {any} */ path, /** @type {any[]} */ ...rest) => {
        const file = await fs.open(path, ...rest);
        if (!/events-\d+\.jsonl$/.test(String(path))) return file;
        return handleWith(file, {
          sync: async () => {
            await this.held?.until;
            return file.sync();
          },
        });
      },
    });
    this.store = await new Store(this.dir, { io }).load();
    const adapter = { name: 'mock', async folderFor() {}, fork() {}, deliver: (/** @type {any[]} */ ...a) => this.turn(.../** @type {[any, any, any]} */ (a)) };
    const config = { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, home: this.dir };
    this.rt = new Runtime({ store: this.store, adapters: new AdapterRegistry().register(adapter), config });
    const take = this.rt.delivery.take.bind(this.rt.delivery);
    this.rt.delivery.take = (/** @type {any} */ id, /** @type {any[]} */ ...rest) => {
      const { handle } = this.store.pending.session(id);
      if (this.acting) this.raced.add(handle);
      else this.raced.delete(handle);
      return take(id, ...rest);
    };
  }
  async restart() {
    this.tell('— Postbox restarts');
    await this.stored();
    await this.store.flush();
    await this.store.close();
    this.turns = [];
    this.copy = null;
    await this.start();
    this.rt.drainAll();
  }
  /** Every act, and every comment it stores, is over. */
  async stored() {
    await this.acts;
    await Promise.all(this.answering.splice(0));
    await this.rt.apps.reviews.settled();
  }
  async close() {
    await this.stored();
    await this.store.flush();
    await this.store.close();
    await fs.rm(this.dir, { recursive: true, force: true });
  }
  /** A commit the disk is slow to take: what's written meanwhile is held behind it. */
  hold() {
    this.tell('— a commit is held');
    let free = () => {};
    const until = new Promise((r) => (free = () => r(undefined)));
    this.held = { until, steps: 3, free, commit: this.store.commit([{ type: 'settings', data: { theme: 'system' } }]) };
  }
  /** Held until the answers behind it land too, so no second hold gates their sync meanwhile; a second call joins the first. */
  letGo() {
    this.landing ??= (async () => {
      const { free, commit } = this.held;
      free();
      await commit;
      await Promise.all(this.answering.splice(0));
      this.held = null;
      this.landing = null;
      this.tell('— the held commit lands');
    })();
    return this.landing;
  }
  /** @param {any} _s @param {any} _m @param {any} _ctx  one turn: the model's */
  async turn(_s, _m, _ctx) {}
  endTurns() {
    for (const end of this.turns.splice(0)) end();
  }
  async calm() {
    for (let i = 0; i < 500 && (i < 2 || arrange.liveTurns(this.rt) || this.turns.length); i++) {
      this.endTurns();
      await sleep(2);
    }
    await sleep(3);
  }
  block(/** @type {any} */ change) {
    const now = this.ids && this.item()?.block;
    return {
      id: 'plan',
      type: 'review',
      version: 1,
      title: now?.title ?? 'plan.md',
      fallback: 'The plan',
      format: 'markdown',
      content: now?.content ?? FIRST.join('\n'),
      ...change,
    };
  }
}
