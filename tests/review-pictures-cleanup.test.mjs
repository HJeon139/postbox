import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { fitWithin, picturesOf, verifiedBytes } from '../server/review-picture-files.mjs';
import { grantedRead, holdCopies, tidyTyped } from '../server/review-picture-grants.mjs';
import { atRevision } from '../server/review-picture-past.mjs';
import { FIRST, OLD, revisedRoom, sha, textOf } from './review-pictures-revised-room.mjs';
import { holdOpen, imageParts, room } from './review-pictures-room.mjs';

/** Runs cleanup after chart.png has been fitted and before old.png can be copied. @param {any} f @param {() => Promise<any>} start */
async function tidyDuringFit(f, start) {
  const tidy = () => tidyTyped(f.rt.store, f.t.id, f.item().id);
  await tidy();
  const [, old] = picturesOf(f.rt.assets, f.t.id, atRevision(f.item(), 1).it);
  const { ready, release, real } = holdOpen(old.from);
  try {
    const result = start();
    await Promise.race([ready, result.then(() => assert.fail('the fit ended before opening old.png'))]);
    await tidy();
    return result;
  } finally {
    fs.promises.open = real;
    syncBuiltinESMExports();
    release();
  }
}

test('#2933 cleanup while fitting the second picture leaves both earlier pictures for the read', async () => {
  const f = await revisedRoom();
  await f.during('beta', async (/** @type {any} */ c) => {
    const args = { id: 'viz', version: 1, pictures: ['chart.png', 'old.png'] };
    const out = await tidyDuringFit(f, () => f.mcp(c, f.sb, 'read_message', args));
    assert.equal(f.rt.turns.get(f.sb.id).pictureReads, undefined, 'neither image grants a Read');
    c.text('Read.');
    assert.deepEqual(
      imageParts(out).map((/** @type {any} */ p) => sha(Buffer.from(p.data, 'base64'))),
      [sha(FIRST), sha(OLD)],
      textOf(out),
    );
  });
});

test('#2933 cleanup during a turn’s fit leaves the earlier copies for its file grants, then removes them', async () => {
  const f = await revisedRoom({ promptImages: 'files', images: false });
  f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => {
    const record = s.reviewPictures[f.item().id];
    const past = { revision: 1, names: ['chart.png', 'old.png'], wakes: 0, at: 1 };
    return { reviewPictures: { [f.item().id]: { ...record, past } } };
  });
  const tidy = () => tidyTyped(f.rt.store, f.t.id, f.item().id);
  const path = await tidyDuringFit(f, () =>
    f.during('beta', async (/** @type {any} */ c) => {
      const [chart, old] = f.turnsOf('beta').at(-1).message.pictures.given;
      await tidy();
      const turn = f.rt.turns.get(f.sb.id);
      assert.ok(grantedRead(turn, 'Read', { file_path: chart.path }));
      assert.ok(grantedRead(turn, 'Read', { file_path: old.path }));
      assert.deepEqual(fs.readFileSync(chart.path), FIRST);
      c.text('Read.');
      return chart.path;
    }),
  );
  await tidy();
  assert.equal(fs.existsSync(path), false);
});

test('#2933 a fit waits for a removal already under way and checks the new copy', async () => {
  const f = await room();
  const it = f.item();
  const path = f.asked().message.pictures.given[0].path;
  const removing = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const real = fs.promises.rm;
  fs.promises.rm = async (file, options) => {
    if (file === path) {
      removing.resolve();
      await gate.promise;
    }
    return real(file, options);
  };
  syncBuiltinESMExports();
  const { hold, release } = holdCopies();
  // As after an update, the pending item no longer shows the picture the reader wants.
  const store = { dir: f.rt.store.dir, pending: { item: () => ({ files: [] }) }, flush: () => f.rt.store.flush() };
  const cleanup = tidyTyped(store, f.t.id, it.id);
  try {
    await removing.promise;
    const checks = {
      hold(file) {
        const pending = hold(file);
        assert.ok(pending, 'the fit reached the copy while its removal was pending');
        gate.resolve();
        return pending;
      },
    };
    const { given } = await fitWithin(store, f.t.id, it, picturesOf(f.rt.assets, f.t.id, it), { count: 1, bytes: FIRST.length }, { checks });
    assert.equal(given.length, 1);
    assert.deepEqual(await verifiedBytes(path, given[0]), FIRST);
  } finally {
    gate.resolve();
    fs.promises.rm = real;
    syncBuiltinESMExports();
    release();
    await cleanup;
  }
});

test('#2933 cleanup rechecks a hold acquired during its flush and resumes on the last release', async () => {
  const f = await room();
  const path = f.asked().message.pictures.given[0].path;
  const flushing = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const removed = Promise.withResolvers();
  let started = false;
  const store = {
    get dir() {
      started = true;
      return f.rt.store.dir;
    },
    pending: { item: () => ({ files: [] }) },
    flush() {
      flushing.resolve();
      return gate.promise;
    },
  };
  const { hold, release } = holdCopies();
  const real = fs.promises.rm;
  fs.promises.rm = async (file, options) => {
    await real(file, options);
    if (file === path) removed.resolve();
  };
  syncBuiltinESMExports();
  const cleanup = tidyTyped(store, f.t.id, f.item().id);
  try {
    await Promise.race([flushing.promise, cleanup.then(() => assert.fail('cleanup skipped the flush'))]);
    hold(path);
    gate.resolve();
    await cleanup;
    assert.ok(fs.existsSync(path), 'cleanup kept the copy for the new reader');
    started = false;
    release();
    assert.ok(started, 'the last release started another cleanup of the folder');
    await removed.promise;
    assert.equal(fs.existsSync(path), false);
  } finally {
    gate.resolve();
    release();
    fs.promises.rm = real;
    syncBuiltinESMExports();
    await cleanup;
  }
});
