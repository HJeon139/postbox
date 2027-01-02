// A message is never in the log without the entry that wakes its reader: the kill can come after any write, and the folder
// as it stood then is loaded again here (server/store-run.mjs; row 7.4 of designs/review-cases.md).

import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { plainTurn } from './plain-turn.mjs';
import { reviewItem } from './review-item.mjs';
import { disk, handleWith } from './store-jsonl-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const REVIEW = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nTwo.' };

/** A room with @author, @critic and @perf on disk, which keeps its log as it stood after each write. */
async function room() {
  const dir = tempDir('pb-message-wake-');
  /** @type {Buffer[]} */
  const logs = [];
  const io = disk({
    open: async (/** @type {string} */ path, /** @type {any[]} */ ...rest) => {
      const file = await /** @type {any} */ (fs).open(path, ...rest);
      if (!/events-\d+\.jsonl$/.test(String(path))) return file;
      const write = async (/** @type {any[]} */ ...args) => {
        const done = await /** @type {any} */ (file).write(...args);
        logs.push(await fs.readFile(path));
        return done;
      };
      return handleWith(file, { write });
    },
  });
  const store = await new Store(dir, { io, snapshotEvery: Number.POSITIVE_INFINITY }).load();
  const says = /** @type {Record<string, string>} */ ({});
  const deliver = async (/** @type {any} */ se, /** @type {any} */ message, /** @type {any} */ ctx) => {
    const text = says[se.handle];
    delete says[se.handle];
    await (text ? ctx.text(text) : plainTurn(rt, se.id, message, 'Done.')(ctx));
  };
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(/** @type {any} */ ({ name: 'mock', async folderFor() {}, fork() {}, deliver })),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, home: dir },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: ['author', 'critic', 'perf'].map((handle) => rt.createPersona({ handle }).id) });
  const [author, critic] = ['author', 'critic'].map((h) => arrange.agentIn(rt, t.id, h));
  assert.equal(rt.toolsFor(author.id).show_block({ block: REVIEW }).ok, true);
  const item = () =>
    reviewItem(
      rt,
      t.id,
      store.items(t.id).find((i) => i.kind === 'block'),
    );
  /** Until no turn runs and the writer has nothing to do, as Postbox is most of the time. */
  const idle = async () => {
    for (let i = 0, quiet = 0; i < 2000 && quiet < 5; i++) {
      await new Promise((ok) => setImmediate(ok));
      quiet = arrange.liveTurns(rt) || store.running || store.queue.length ? 0 : quiet + 1;
    }
  };
  return { store, rt, t, author, critic, says, logs, item, idle };
}

/** What in a state wakes someone: anything, where an entry from its item must be there. */
const WAKES = {
  'the person’s message': (/** @type {any} */ i) => (i.kind === 'user' ? i.text : null),
  'an agent’s mention': (/** @type {any} */ i) => (i.kind === 'agent' && i.status === 'done' && i.text.includes('@critic') ? i.text : null),
  // @all (#2261) wakes every agent, so each it went to has an entry.
  'the person’s @all': (/** @type {any} */ i) => i.kind === 'user' && i.toAll,
  'an agent’s @all': (/** @type {any} */ i) => i.kind === 'agent' && i.status === 'done' && i.text.includes('@all'),
  'a reviewer’s comment': (/** @type {any} */ i) => i.review?.first.find((/** @type {any} */ x) => x.said[0][1].author === '@critic')?.id,
  'the person’s review': (/** @type {any} */ i) => i.answer?.at,
};
const SOURCE = {
  'the person’s message': 'person',
  'an agent’s mention': 'mention',
  'the person’s @all': 'person',
  'an agent’s @all': 'mention',
  'a reviewer’s comment': 'review',
  'the person’s review': 'answer',
};

test('a message and the entry that wakes its reader are in the log together, whichever write a kill comes after', async () => {
  const r = await room();
  const { rt, t, item } = r;
  await r.idle();
  rt.sendMessage(t.id, { text: '@author go on' });
  await r.idle();
  r.says.author = 'Over to you, @critic.';
  rt.sendMessage(t.id, { text: '@author ask for a review' });
  await r.idle();
  assert.equal((await rt.toolsFor(r.critic.id).review_block({ blockId: 'plan', comments: [{ line: 1, text: 'Why one?' }] })).ok, true);
  await r.idle();
  await rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 2, text: 'And two?' }] }, 1);
  await r.idle();
  rt.sendMessage(t.id, { text: '@all where are we?' });
  await r.idle();
  r.says.author = 'Anything against shipping, @all?';
  rt.sendMessage(t.id, { text: '@author ask everyone' });
  await r.idle();
  await r.store.close();

  /** @type {Record<string, number>} */
  const seen = {};
  /** @type {string[]} */
  const parted = [];
  for (const [n, log] of r.logs.entries()) {
    const dir = tempDir('pb-message-wake-image-');
    await fs.writeFile(join(dir, 'events-1.jsonl'), log);
    const again = await new Store(dir).load();
    await again.close();
    const { state } = again;
    const entries = Object.values(state.inbox).flat();
    for (const i of state.items[t.id] ?? [])
      for (const [what, of] of Object.entries(WAKES)) {
        if (!of(i)) continue;
        seen[what] = (seen[what] ?? 0) + 1;
        const source = /** @type {any} */ (SOURCE)[what];
        const woken = entries.filter((/** @type {any} */ e) => e.source === source && e.itemId === i.id).length;
        const all = { 'the person’s @all': 3, 'an agent’s @all': 2 }[what] ?? 1; // an agent’s own message doesn’t come back to it
        if (woken < all) parted.push(`after write ${n + 1}: ${what} wakes ${woken} of ${all}`);
      }
  }
  for (const what of Object.keys(WAKES)) assert.ok(seen[what], `${what} was sent`);
  assert.deepEqual(parted, []);
});
