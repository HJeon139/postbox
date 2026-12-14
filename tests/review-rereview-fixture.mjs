// A room with a review, its author and two reviewers, @critic and @perf, every turn heard: the fixture of #2216's tests.
import assert from 'node:assert/strict';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { reviewIn } from './review-item.mjs';

export const base = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown' };
export const V1 = ['# Plan', '', 'We index first.', 'Then we cache.', 'Last line.'].join('\n');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** @param {(handle: string, m: any) => any} [onDeliver] */
export function setup(onDeliver = () => {}) {
  const store = new Store(null);
  /** @type {{ handle: string, message: any }[]} */
  const heard = [];
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({
      name: 'mock',
      async folderFor() {},
      fork() {},
      async deliver(s, m, ctx) {
        heard.push({ handle: s.handle, message: m });
        await onDeliver(s.handle, m);
        // A turn a mention started owes a reply (#485).
        if (m.kind !== 'event') await ctx.text('On it.');
      },
    }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const handles = ['author', 'critic', 'perf'];
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: handles.map((handle) => rt.createPersona({ handle }).id) });
  const [author, critic, perf] = handles.map((h) => arrange.agentIn(rt, t.id, h));
  assert.equal(rt.toolsFor(author.id).show_block({ block: { ...base, content: V1 } }).ok, true);
  const item = () => reviewIn(rt, t.id, 'plan');
  const thread = (id) => item().block.threads.find((th) => th.id === id);
  const update = async (block) => {
    const r = await rt.toolsFor(author.id).update_block({ block: { ...base, content: item().block.content, threads: item().block.threads, ...block } });
    assert.equal(r.ok, true, r.message);
    return r;
  };
  const rereviews = (handle) => heard.filter((h) => h.handle === handle && h.message.event?.action === 'rereview');
  const settle = async () => {
    for (let i = 0; i < 200 && arrange.liveTurns(rt); i++) await sleep(5);
    await sleep(5);
  };
  return { rt, t, author, critic, perf, item, thread, update, heard, rereviews, settle };
}
