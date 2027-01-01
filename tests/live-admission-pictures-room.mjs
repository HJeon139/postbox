// #2581: a room where @coder’s Claude Code process outlived its first turn with a background job running
// (live-admission-room.mjs’s recording), and @alpha, on a stand-in backend, then shows a review of these figures that
// requires coder. The ask enters coder’s idle process, as any message whose turn would be the same process does.

import fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { after } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { RECORDING } from './live-admission-room.mjs';
import { runtimeOn, until } from './live-process-room.mjs';
import { tempDir } from './temp-dirs.mjs';

const stores = /** @type {any[]} */ ([]);
after(() => Promise.all(stores.map((s) => s.close())));

/** An SVG a review takes, which no model takes as an image (why: kind). */
export const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');

/**
 * @param {Record<string, Buffer>} figures
 * @param {{ before?: (r: { rt: any, se: any }) => void }} [o]  before: runs once coder’s process runs on, before alpha shows the review
 */
export async function pictureRoom(figures, { before } = {}) {
  const root = tempDir('pb-live-pictures-');
  const folder = join(root, 'work');
  await mkdir(join(folder, 'figs'), { recursive: true });
  for (const [name, bytes] of Object.entries(figures)) await writeFile(join(folder, 'figs', name), bytes);
  const store = await new Store(join(root, 'data')).load();
  stores.push(store);
  let go = () => {};
  const resume = new Promise((r) => (go = () => r(undefined)));
  const { rt, spawned, killed, children } = runtimeOn(store, [RECORDING, 'block'], { pauseAfter: 12, resume });
  const steps = /** @type {((ctx: any) => Promise<void>)[]} */ ([]);
  rt.adapters.register({
    name: 'mock',
    capabilities: {},
    folderFor: async () => folder,
    async deliver(/** @type {any} */ _se, /** @type {any} */ _m, /** @type {any} */ ctx) {
      await (steps.shift() ?? (async () => {}))(ctx);
    },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: tempDir('pb-live-pictures-project-') });
  const coder = rt.createPersona({ handle: 'coder', backend: 'claude-code' });
  const alpha = rt.createPersona({ handle: 'alpha', backend: 'mock' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [coder.id, alpha.id] });
  const se = arrange.sessionsIn(rt, t.id).find((s) => s.handle === 'coder');
  const sa = arrange.sessionsIn(rt, t.id).find((s) => s.handle === 'alpha');
  rt.sendMessage(t.id, { text: '@coder run the job in the background' });
  await until(() => rt.running.executionOf(se.id)?.outlived === true && spawned[0]?.paused, 'the first turn ended with its process running on');
  before?.({ rt, se });
  const names = Object.keys(figures);
  const shown = new Promise((ok, fail) =>
    steps.push(async (c) => {
      const block = {
        id: 'viz',
        type: 'review',
        version: 1,
        format: 'markdown',
        content: names.map((n) => `![${n}](figs/${n})`).join('\n'),
        fallback: 'A review.',
        required: ['coder'],
        files: names.map((n) => ({ path: `figs/${n}` })),
      };
      const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_block', arguments: { block } } };
      const out = await handleMcp(rt, sa.id, call, new URL(c.mcpUrl).searchParams.get('turn'));
      c.text('Shown.');
      if (out.result.isError) fail(new Error(out.result.content[0].text));
      else ok(out);
    }),
  );
  rt.sendMessage(t.id, { text: '@alpha show it' });
  await shown;
  return { rt, store, t, se, sa, spawned, killed, children, go: () => go() };
}

/**
 * Holds the nth open of a review’s picture file (under its `.files` folder) in coder’s turn, or fails it.
 * @param {number} nth @param {{ fail?: boolean }} [o]
 */
export function holdRead(nth, { fail = false } = {}) {
  /** @type {any} */
  let room = null;
  let n = 0;
  /** @type {() => void} */
  let entered = () => {};
  /** @type {() => void} */
  let release = () => {};
  const ready = new Promise((r) => (entered = () => r(undefined)));
  const gate = new Promise((r) => (release = () => r(undefined)));
  const real = fs.promises.open;
  // @ts-expect-error a stand-in that holds one read of the ask’s turn
  fs.promises.open = async (/** @type {any} */ p, /** @type {any[]} */ ...args) => {
    if (room?.rt.turns.has(room.se.id) && String(p).includes('.files/') && ++n === nth) {
      entered();
      if (fail) throw Object.assign(new Error('held read failed'), { code: 'EIO' });
      await gate;
    }
    return real(p, ...args);
  };
  syncBuiltinESMExports();
  return {
    before: (/** @type {any} */ r) => (room = r),
    ready,
    restore: () => {
      release();
      fs.promises.open = real;
      syncBuiltinESMExports();
    },
  };
}
