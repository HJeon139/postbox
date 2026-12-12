// A room with one review, its author @researcher and a reviewer @critic, every turn of theirs heard and over at once:
// the fixture of #2215's tests of the person's part in a review.
import assert from 'node:assert/strict';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';

export const draft = {
  id: 'plan',
  type: 'review',
  version: 1,
  title: 'plan.md',
  fallback: 'The plan',
  format: 'markdown',
  content: '# Plan\n\nWe index first.\nLast line.',
};
export const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** @param {(m: any) => any} [onDeliver]  what each delivery does before its turn ends */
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
      async deliver(/** @type {any} */ s, /** @type {any} */ m) {
        heard.push({ handle: s.handle, message: m });
        await onDeliver(m);
      },
    }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const personas = ['researcher', 'critic'].map((handle) => rt.createPersona({ handle }).id);
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: personas });
  const [mine, theirs] = ['researcher', 'critic'].map((h) => arrange.agentIn(rt, t.id, h));
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  const item = (id = 'plan') => store.items(t.id).find((/** @type {any} */ i) => i.kind === 'block' && i.block.id === id);
  const events = () => heard.filter((h) => h.handle === 'researcher' && h.message.kind === 'event');
  const settle = async () => {
    for (let i = 0; i < 200 && arrange.liveTurns(rt); i++) await sleep(5);
    await sleep(5);
  };
  return { rt, t, mine, theirs, item, heard, events, settle };
}

/** A room with critic’s thread on line 3, where @researcher can be kept busy. */
export async function room() {
  /** @type {(() => void)[]} */
  const gates = [];
  let hold = false;
  const s = setup(async () => {
    if (!hold) return;
    hold = false;
    await new Promise((r) => gates.push(() => r(undefined)));
  });
  s.rt.toolsFor(s.theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  return {
    ...s,
    threads: () => s.item().block.threads,
    busy: async () => {
      hold = true;
      s.rt.sendMessage(s.t.id, { text: '@researcher go' });
      for (let i = 0; i < 200 && !gates.length; i++) await sleep(5);
    },
    release: async () => {
      for (const go of gates.splice(0)) go();
      await s.settle();
    },
    status: (/** @type {string} */ threadId, /** @type {string} */ status) => s.rt.act(s.t.id, s.item().id, '@status', { threadId, status }),
    send: (/** @type {any[]} */ comments, verdict = 'comment') => s.rt.act(s.t.id, s.item().id, 'submit', { verdict, comments }, s.item().revision ?? 1),
    update: (/** @type {any} */ block) =>
      s.rt.toolsFor(s.mine.id).update_block({ block: { ...draft, content: s.item().block.content, threads: s.item().block.threads, ...block } }),
    said: () => s.heard.filter((h) => h.handle === 'researcher').map((h) => formatMessage(h.message).split('\n\n[Postbox] Background')[0]),
  };
}
