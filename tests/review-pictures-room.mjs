// The room the tests of a review’s pictures run in (#2581, server/review-pictures.mjs): alpha shows a review that
// requires beta, on a backend that keeps what each turn was given and runs a step queued for its agent, which may throw.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { after } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Blobs } from '../server/blobs.mjs';
import { handleMcp } from '../server/mcp.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A valid PNG of about `bytes` bytes, padded with a text chunk: a picture past a size limit, drawn fast. @param {number} bytes @param {number} [grey] */
export const sized = (bytes, grey = 0x80) => png(40, 30, Math.max(0, bytes - 120), grey);
const stores = [];
after(() => Promise.all(stores.map((s) => s.close())));

/** An adapter that works in a folder, keeps what each turn was given, and runs the step queued for its agent, which may throw. */
class InFolder {
  name = 'mock';
  constructor(folder, capabilities) {
    this.folder = folder;
    this.capabilities = capabilities;
    this.next = new Map();
    /** @type {{ handle: string, message: any, ctx: any }[]} */
    this.given = [];
  }
  async folderFor() {
    return this.folder;
  }
  async deliver(se, message, ctx) {
    this.given.push({ handle: se.handle, message, ctx });
    const steps = this.next.get(se.handle) ?? [];
    await (steps.shift() ?? (async () => {}))(ctx);
  }
  /** Queues a step for handle’s next turn. @param {string} handle @param {(ctx: any) => Promise<unknown>} step */
  queue(handle, step) {
    this.next.set(handle, [...(this.next.get(handle) ?? []), step]);
  }
}

/** A review block of these figures, which requires beta. @param {string} id @param {string[]} names @param {string} [content] */
const reviewOf = (id, names, content) => ({
  id,
  type: 'review',
  version: 1,
  format: 'markdown',
  content: content ?? names.map((n) => `![${n}](figs/${n})`).join('\n'),
  fallback: 'A review.',
  required: ['beta'],
  files: names.map((n) => ({ path: `figs/${n}` })),
});

/**
 * What resolves once no turn runs: it looks again each time a turn settles or exits, never on a timer.
 * @param {any} rt @returns {() => Promise<void>}
 */
function idleOf(rt) {
  /** @type {(() => void)[]} */
  const waiting = [];
  const look = () =>
    setImmediate(() => {
      for (const ok of waiting.splice(0)) ok();
    });
  rt.bus.on('turn.settled', look);
  rt.bus.on('turn.exited', look);
  return async () => {
    while (rt.turns.size) await new Promise((ok) => waiting.push(ok));
  };
}

/**
 * The author updates the review in a turn of its own, beside any turn that runs, and gives the tool’s answer as it
 * comes, before that turn ends. @param {{ rt: any, t: any, adapter: InFolder, author: string, sg: any, mcp: any, block: any }} r
 */
const editOf =
  ({ rt, t, adapter, author, sg, mcp, block }) =>
  (/** @type {string} */ content, /** @type {string[]} */ names) =>
    new Promise((ok, fail) => {
      adapter.queue(author, async (c) => {
        await mcp(c, sg, 'update_block', { block: block(content, names) }).then(ok, fail);
        c.text('Updated.');
      });
      rt.sendMessage(t.id, { text: `@${author} update it` });
    });

/**
 * A room where alpha shows a review of `figures` (name → PNG bytes) that requires beta, on a backend with these
 * capabilities. `before` runs on the adapter before the review is shown, to queue the step of beta’s first turn. With
 * `author`, a third agent of that handle shows it (sg), and alpha only reads it, as an agent that isn’t asked to.
 * @param {Record<string, Buffer>} figures @param {any} capabilities
 * @param {{ perReview?: number, author?: string, before?: (a: InFolder, r: { rt: any, sb: any }) => void }} [o]
 */
export async function room(
  figures = { 'chart.png': png(40, 30) },
  capabilities = { promptImages: 'parts', images: true },
  { perReview = 8, author = 'alpha', before = () => {} } = {},
) {
  const root = tempDir('pb-pictures-');
  const folder = join(root, 'work');
  await mkdir(join(folder, 'figs'), { recursive: true });
  for (const [name, bytes] of Object.entries(figures)) await writeFile(join(folder, 'figs', name), bytes);
  const store = await new Store(join(root, 'data')).load();
  stores.push(store);
  const adapter = new InFolder(folder, capabilities);
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
    blobs: new Blobs(join(root, 'blobs')),
  });
  const idle = idleOf(rt);
  store.emit('project', { id: 'p1', name: 'P', folder: null });
  const handles = [...new Set(['alpha', 'beta', author])];
  const [a, b, ...more] = handles.map((handle) => rt.createPersona({ handle }));
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [a.id, b.id, ...more.map((p) => p.id)] });
  const [sa, sb] = ['alpha', 'beta'].map((h) => arrange.sessionsIn(rt, t.id).find((s) => s.handle === h));
  const sg = arrange.sessionsIn(rt, t.id).find((s) => s.handle === author);
  /** Runs step(ctx) in a turn of handle’s, woken by a message to it, and gives what it returns once the turn ends. */
  const during = async (handle, step = async () => null) => {
    const done = new Promise((ok, fail) => adapter.queue(handle, async (c) => step(c).then(ok, fail)));
    rt.sendMessage(t.id, { text: `@${handle} go` });
    const out = await done;
    await idle();
    return out;
  };
  const mcp = (c, se, name, args) =>
    handleMcp(rt, se.id, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, new URL(c.mcpUrl).searchParams.get('turn'));
  const all = Object.keys(figures);
  // A review carries at most 8 files (LIMITS.appFiles): more go in a second review, viz-2, and so on.
  const groups = Array.from({ length: Math.ceil(all.length / perReview) }, (_, i) => all.slice(i * perReview, (i + 1) * perReview));
  const block = (content, names = groups[0], id = 'viz') => reviewOf(id, names, content);
  before(adapter, { rt, sb });
  const shown = await during(author, async (c) => {
    let last;
    for (const [i, names] of groups.entries()) last = await mcp(c, sg, 'show_block', { block: block(undefined, names, i ? `viz-${i + 1}` : 'viz') });
    return last;
  });
  assert.equal(shown.result.isError, false, shown.result.content[0].text);
  await idle();
  const edit = editOf({ rt, t, adapter, author, sg, mcp, block });
  /** What handle’s turns were given, the first one the turn that asked it to review. */
  const turnsOf = (handle) => adapter.given.filter((g) => g.handle === handle);
  const asked = () => turnsOf('beta')[0];
  const item = () => rt.store.items(t.id).find((i) => i.block?.id === 'viz');
  return { rt, t, a, sa, sb, sg, author, during, idle, mcp, block, edit, turnsOf, asked, adapter, item, root };
}

export const imageParts = (out) => (out.result?.content ?? []).filter((p) => p.type === 'image');

/** Holds the first open of path until released: ready once it’s held. @param {string} path */
export function holdOpen(path) {
  /** @type {() => void} */
  let release = () => {};
  /** @type {() => void} */
  let entered = () => {};
  const ready = new Promise((r) => (entered = () => r(undefined)));
  const gate = new Promise((r) => (release = () => r(undefined)));
  const real = fs.promises.open;
  let held = false;
  // @ts-expect-error a stand-in that holds the older read on its first open of the copy
  fs.promises.open = async (/** @type {any} */ p, /** @type {any[]} */ ...args) => {
    if (p === path && !held) {
      held = true;
      entered();
      await gate;
    }
    return real(p, ...args);
  };
  syncBuiltinESMExports();
  return { ready, release, real };
}
