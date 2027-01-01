// A restart and a review’s pictures (#2581): Postbox is killed at a point of a reviewer’s turn, in a child process, and
// started again on the same store, read back from disk. Pictures a cut-off turn may not have given its agent go again;
// those of a turn that finished don’t; a typed copy cut off before its rename is made again whole.

import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry } from '../../server/adapters/adapter.mjs';
import { Blobs } from '../../server/blobs.mjs';
import { settleInterrupted, stopStreaming } from '../../server/restart-sweep.mjs';
import { Runtime } from '../../server/runtime.mjs';
import { Store } from '../../server/store.mjs';
import * as arrange from '../arrange.mjs';
import { room, sized } from '../review-pictures-room.mjs';

const blockIds = (/** @type {any} */ message) => message?.pictures?.given.map((/** @type {any} */ p) => p.blockId) ?? [];
const mode = process.env.PB_PICTURES_CUT;

/** In the child: a room, cut at the point `mode` names, which reports what it wrote and waits to be killed. */
async function child() {
  const f = mode === 'rename' ? await room() : await room({ 'a.png': sized(1000, 1), 'b.png': sized(1000, 2) }, undefined, { perReview: 1 });
  let reported = false;
  const report = async (/** @type {any} */ extra) => {
    if (reported) return new Promise(() => {});
    reported = true;
    await f.rt.store.flush();
    /** @type {any} */ (process).send({ root: f.root, t: f.t.id, sb: f.sb.id, ...extra });
    await new Promise(() => {});
  };
  if (mode === 'complete') return report({});
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  if (mode === 'adapter') f.adapter.queue('beta', async () => report({}));
  else if (mode === 'rename') {
    const final = f.asked().message.pictures.given[0].path;
    await fs.promises.unlink(final);
    const rename = fs.promises.rename;
    fs.promises.rename = async (from, to) => {
      if (to === final) await report({ from, final });
      return rename(from, to);
    };
  } else {
    // The second picture’s typed copy, the first’s made: between the two reviews.
    const { stat, lstat } = fs.promises;
    let seen = 0;
    const wrap =
      (/** @type {any} */ real) =>
      async (/** @type {any} */ path, /** @type {any[]} */ ...rest) => {
        if (typeof path === 'string' && path.includes(f.root) && path.includes('.typed/') && ++seen === 2) await report({});
        return real(path, ...rest);
      };
    fs.promises.stat = wrap(stat);
    fs.promises.lstat = wrap(lstat);
  }
  syncBuiltinESMExports();
  f.rt.sendMessage(f.t.id, { text: '@beta go' });
}

if (mode) await child();

/** Runs the child to its cut and kills it. @param {string} cut @param {any} t */
async function cutAt(cut, t) {
  const proc = fork(fileURLToPath(import.meta.url), [], {
    env: { ...process.env, PB_PICTURES_CUT: cut },
    execArgv: [],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exit = once(proc, 'exit');
  t.after(() => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
  });
  const [data] = await Promise.race([
    once(proc, 'message'),
    exit.then(([code]) => {
      throw new Error(`The child exited, code ${code}.`);
    }),
  ]);
  proc.kill('SIGKILL');
  assert.deepEqual(await exit, [null, 'SIGKILL']);
  t.after(() => fs.promises.rm(data.root, { force: true, recursive: true }));
  return data;
}

/**
 * Postbox started again on the child’s store: beta’s next turn, which reviews’ pictures it carried, and beta’s record
 * as the restart’s sweep left it, before that turn wrote its own (swept). @param {any} data
 */
async function restarted(data) {
  const store = await new Store(join(data.root, 'data')).load();
  /** @type {any[]} */
  const given = [];
  const rt = new Runtime({
    store,
    blobs: new Blobs(join(data.root, 'blobs')),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
    adapters: new AdapterRegistry().register({
      name: 'mock',
      capabilities: { promptImages: 'parts', images: true },
      async folderFor() {
        return join(data.root, 'work');
      },
      async deliver(/** @type {any} */ se, /** @type {any} */ message) {
        if (se.id === data.sb) given.push(message);
      },
    }),
  });
  settleInterrupted(rt);
  stopStreaming(rt);
  const swept = structuredClone(store.pending.session(data.sb)?.reviewPictures ?? {});
  rt.drainAll();
  const ended = new Promise((ok) =>
    rt.bus.on('turn.settled', ({ turn }) => {
      if (turn.sessionId === data.sb) ok(undefined);
    }),
  );
  rt.sendMessage(data.t, { text: '@beta go' });
  await ended;
  await store.close();
  return { given: given.flatMap(blockIds).sort(), swept };
}

/** Whether a record still holds anything of a turn: what the sweep removes (pendingDropped). @param {Record<string, any>} records */
const holding = (records) => Object.values(records).some((r) => r?.held?.length || r?.pending);

test('a finished turn’s pictures aren’t sent again after a restart, and the sweep keeps its record', async (t) => {
  const { given, swept } = await restarted(await cutAt('complete', t));
  assert.deepEqual(given, []);
  assert.deepEqual(
    Object.values(swept).map((r) => r.names),
    [['a.png'], ['b.png']],
    'what reached the agent stays',
  );
  assert.equal(holding(swept), false);
});

test('a kill while a turn’s pictures are made ready leaves none recorded, so they all go after the restart', async (t) => {
  assert.deepEqual((await restarted(await cutAt('fitting', t))).given, ['viz', 'viz-2']);
});

test('a kill once the adapter has the turn, before it reached the agent, sends its pictures again after the restart', async (t) => {
  const { given, swept } = await restarted(await cutAt('adapter', t));
  assert.deepEqual(given, ['viz', 'viz-2']);
  // The sweep itself removes what the cut-off turn held, on disk, before any turn starts (restart-sweep.mjs).
  assert.equal(holding(swept), false, JSON.stringify(swept));
});

test('a kill before a typed copy’s rename leaves the original, and the restart makes the copy whole', async (t) => {
  const data = await cutAt('rename', t);
  const has = (/** @type {string} */ path) =>
    fs.promises.access(path).then(
      () => true,
      () => false,
    );
  assert.equal(await has(data.final), false);
  assert.deepEqual((await restarted(data)).given, ['viz']);
  assert.deepEqual(await fs.promises.readFile(data.final), await fs.promises.readFile(join(data.root, 'work', 'figs', 'chart.png')));
});
