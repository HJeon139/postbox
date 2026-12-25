// A file a review has already, sent again (#2219, server/review-files.mjs): the review keeps the copy it has, with no room
// asked for and no revision, and a lost copy goes back under its own id.

import assert from 'node:assert/strict';
import { mkdir, rm, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { copiesIn, copyOf, png, reviewBlock, setup } from './review-files-fixture.mjs';

const FIG = [{ path: 'figs/a.png' }];
/** A fixture whose agent has figs/a.png, of these bytes. */
async function withFile(bytes = png(4, 3)) {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/a.png'), bytes);
  return f;
}
const folderOf = (f, id) => join(f.root, 'data/reviews', f.t.id, `${f.review(id).id}.files`);
const FULL = async () => ({ bsize: 1, bavail: 0 });

test('#2219 an unchanged file keeps the copy the review has, even with no room for another, and isn’t a revision', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const before = f.review('fig').files;
  arrange.diskOf(f.rt, FULL);
  // Written again, with the same bytes.
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  const r = await f.call('update_block', await reviewBlock('fig', FIG));
  assert.match(r.text, /^Nothing in fig changed/);
  await f.call('update_block', await reviewBlock('fig', FIG, '![Today](figs/a.png) reworded'));
  assert.equal(f.review('fig').revision, 2);
  assert.deepEqual(f.review('fig').files, before);
  assert.equal(f.review('fig').skipped, undefined);
  assert.equal((await copiesIn(f)).length, 1);
});

test('#2219 the same from a side thread, where the review’s update is to one in the conversation', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const before = f.review('fig').files;
  arrange.diskOf(f.rt, FULL);
  const { args, ...given } = await f.rt.assets.blockFiles(f.se.id, 'update_block', await reviewBlock('fig', FIG, 'Reworded'), { threadId: 'th_side' });
  assert.deepEqual(given.files, before);
  assert.deepEqual(given.staged, []);
});

test('#2219 a lost or cut copy is put back under its own id when its agent sends the file again, which is no revision', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const [file] = f.review('fig').files;
  const path = join(folderOf(f, 'fig'), file.copy);
  for (const lose of [() => rm(path), () => truncate(path, 10)]) {
    await lose();
    const r = await f.call('update_block', await reviewBlock('fig', FIG));
    assert.match(r.text, /^Updated the files of fig; it waits on the person/, 'the page is told, so it draws it');
    assert.deepEqual(f.review('fig').files, [file]);
    assert.deepEqual(await copyOf(f, 'fig', file), png(4, 3));
  }
  assert.equal(f.review('fig').revision ?? 1, 1);
  // On one the person approved, it stays approved.
  arrange.setItem(f.rt, f.t.id, f.review('fig').id, { answered: true, answer: { action: 'submit', values: { verdict: 'approve' }, read: true, revision: 1 } });
  await rm(path);
  assert.match((await f.call('update_block', await reviewBlock('fig', FIG))).text, /^Updated the files of fig; it’s accepted: the person approved revision 1/);
  assert.equal(f.review('fig').answered, true);
  assert.deepEqual(await copyOf(f, 'fig', file), png(4, 3));
});

test('#2219 two updates put one lost copy back, and the one refused leaves it', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const [file] = f.review('fig').files;
  await rm(join(folderOf(f, 'fig'), file.copy));
  const both = [1, 2].map(async (n) => f.rt.assets.blockFiles(f.se.id, 'update_block', await reviewBlock('fig', FIG, `Reworded ${n}`)));
  const [first, second] = await Promise.all(both);
  const update = ({ args, settle: _s, ...given }) => f.rt.toolsFor(f.se.id).update_block(args, given);
  assert.equal((await update(first)).ok, true);
  await first.settle?.(true);
  // The text the second replaces can’t be written.
  await mkdir(join(f.root, 'data/reviews', f.t.id, `${f.review('fig').id}.texts`, '2', 'x'), { recursive: true });
  assert.match((await update(second)).message, /couldn’t keep the text of revision 2/);
  await second.settle?.(false);
  assert.deepEqual(await copyOf(f, 'fig', file), png(4, 3));
  assert.equal((await copiesIn(f)).length, 1);
});

test('#2219 lost copies put back push no replaced file out', async () => {
  const f = await withFile(png(2, 2));
  await f.call('show_block', await reviewBlock('fig', FIG));
  for (let i = 0; i < 8; i++) {
    await writeFile(join(f.folder, 'figs/a.png'), png(10 + i, 3));
    await f.call('update_block', await reviewBlock('fig', FIG));
  }
  const { files, pastFiles } = f.review('fig');
  assert.equal(pastFiles.length, 8);
  await rm(join(folderOf(f, 'fig'), files[0].copy));
  await f.call('update_block', await reviewBlock('fig', FIG));
  assert.deepEqual([f.review('fig').files, f.review('fig').pastFiles], [files, pastFiles]);
});

test('#2219 a replaced file sent again is the copy the review still has', async () => {
  const f = await withFile(png(4, 3));
  await f.call('show_block', await reviewBlock('fig', FIG));
  const [first] = f.review('fig').files;
  await writeFile(join(f.folder, 'figs/a.png'), png(8, 8));
  await f.call('update_block', await reviewBlock('fig', FIG));
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  await f.call('update_block', await reviewBlock('fig', FIG));
  assert.deepEqual(f.review('fig').files, [first]);
  assert.deepEqual(
    f.review('fig').pastFiles.map((x) => x.width),
    [8],
  );
});

test('#2219 the same bytes from a new path are named by it', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const [file] = f.review('fig').files;
  await mkdir(join(f.folder, 'new'));
  await writeFile(join(f.folder, 'new/a.png'), png(4, 3));
  await f.call('update_block', await reviewBlock('fig', [{ path: 'new/a.png' }], '![Today](new/a.png)'));
  assert.deepEqual(f.review('fig').files, [{ ...file, ref: 'new/a.png' }]);
});

test('#2219 a replaced revision keeps which files it showed, only where the next one’s differ', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const first = f.review('fig').files[0];
  await f.call('update_block', await reviewBlock('fig', FIG, 'Reworded'));
  await writeFile(join(f.folder, 'figs/a.png'), png(8, 8));
  await f.call('update_block', await reviewBlock('fig', FIG, 'With a new picture'));
  await f.call('update_block', await reviewBlock('fig', undefined, 'Reworded again'));
  assert.deepEqual(
    f.review('fig').past.map((p) => p.files),
    [undefined, [['a.png', 'figs/a.png', first.sha256]], undefined],
  );
});

test('#2219 a replaced revision keeps what it was shown without, though the next one took it', async () => {
  const f = await withFile(Buffer.from('PK\x03\x04'));
  await f.call('show_block', await reviewBlock('fig', FIG, '![A](figs/a.png)'));
  const { skipped } = f.review('fig');
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  await f.call('update_block', await reviewBlock('fig', FIG, '![A](figs/a.png)'));
  const [entry] = f.review('fig').past;
  assert.deepEqual([entry.files, entry.skipped], [[], skipped]);
});

/** The states a review can be in once the person, or its agent, is done with it. */
const ANSWER = { action: 'submit', values: { verdict: 'approve' }, read: true, revision: 1, at: 5 };
const DONE = {
  answered: { answered: true, answer: ANSWER },
  dismissed: { answered: true, answer: { ...ANSWER, action: 'dismiss', values: {} }, closed: { by: 'person', at: 5 } },
  withdrawn: { answered: true, closed: { by: 'agent', handle: 'alpha', reason: 'Done.', at: 5 } },
};
const CLIP = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom'), Buffer.alloc(5000, 7)]);
/** What says where a review stands. */
const stands = ({ answered, answer, closed, revision = 1 }) => ({ answered, answer, closed, revision });

for (const [state, patch] of Object.entries(DONE))
  test(`#2219 a lost video sent again goes back on a review that’s ${state}, which stays so, and nobody is asked`, async () => {
    const f = await withFile(CLIP);
    const it = () => f.review('fig');
    await f.call('show_block', await reviewBlock('fig', FIG));
    arrange.setItem(f.rt, f.t.id, it().id, patch);
    const [file] = it().files;
    const [before, place] = [stands(it()), f.store.items(f.t.id).findIndex((i) => i.id === it().id)];
    await rm(join(folderOf(f, 'fig'), file.copy));
    const r = await f.call('update_block', await reviewBlock('fig', FIG));
    assert.match(
      r.text,
      state === 'answered' ? /^Updated the files of fig; it’s accepted: the person approved revision 1/ : /^Updated the files of fig; it’s still closed/,
    );
    assert.deepEqual(await copyOf(f, 'fig', file), CLIP);
    assert.deepEqual([it().files, stands(it())], [[file], before]);
    assert.equal(
      f.store.items(f.t.id).findIndex((i) => i.id === it().id),
      place,
      'it’s where it was',
    );
  });

for (const [state, patch] of Object.entries({ waiting: {}, ...DONE }))
  test(`#2219 on a review that’s ${state}, the same files sent again ask nobody and open nothing; one changed file asks again`, async () => {
    const f = await withFile(CLIP);
    await writeFile(join(f.folder, 'figs/b.png'), png(6, 6));
    const both = [...FIG, { path: 'figs/b.png' }];
    const it = () => f.review('fig');
    await f.call('show_block', await reviewBlock('fig', both));
    arrange.setItem(f.rt, f.t.id, it().id, patch);
    const [files, before] = [it().files, stands(it())];
    // Rendered again, with the same bytes.
    await writeFile(join(f.folder, 'figs/a.png'), CLIP);
    const same = await f.call('update_block', await reviewBlock('fig', both));
    assert.match(same.text, /^Nothing in fig changed/);
    assert.deepEqual([it().files, stands(it()), it().updatedAt], [files, before, undefined]);
    await writeFile(join(f.folder, 'figs/b.png'), png(7, 7));
    await f.call('update_block', await reviewBlock('fig', both));
    assert.deepEqual(stands(it()), { answered: false, answer: null, closed: null, revision: 2 });
    assert.deepEqual(it().files[0], files[0], 'the file that didn’t change keeps its copy');
  });

test('#2219 a record that says less than Postbox knows now is filled in on an answered review, which stays answered', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const it = f.review('fig');
  const { moves, ...less } = it.files[0];
  arrange.setItem(f.rt, f.t.id, it.id, { ...DONE.answered, files: [less] });
  assert.match((await f.call('update_block', await reviewBlock('fig', FIG))).text, /^Updated the files of fig; it’s accepted: the person approved revision 1/);
  assert.deepEqual(f.review('fig').files, [{ ...less, moves }]);
  assert.equal(f.review('fig').answered, true);
});

test('#2417 the same from a temporary agent, whose update is to the review of the agent that started it', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const before = f.review('fig').files;
  const kid = f.rt.ensureSession(f.t.id, f.rt.createPersona({ handle: 'kid' }).id);
  f.store.emit('persona', { ...f.store.pending.persona(kid.personaId), child: { by: f.se.id, parent: f.se.personaId } });
  arrange.diskOf(f.rt, FULL);
  const { args, ...given } = await f.rt.assets.blockFiles(kid.id, 'update_block', await reviewBlock('fig', FIG, 'Reworded'));
  assert.deepEqual(given.files, before, 'it keeps the copy the review has, with no room for another');
  assert.deepEqual(given.staged, []);
});
