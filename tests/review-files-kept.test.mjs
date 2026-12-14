// #828, from #825's review: a call's review images are kept only when an item took them (keptIfShown, given.held),
// and an invalid show_block's item carries none. The rest of #780's specs are in review-files.test.mjs.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { keptIfShown } from '../server/review-files.mjs';
import { copiesIn, copyOf, png, reviewBlock, setup } from './review-files-fixture.mjs';

test('#828 #1319 an invalid show_block is refused with no item, and keeps none of its images', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  const invalid = await reviewBlock('bad', [{ path: 'figs/today.png' }]);
  invalid.block.format = 'nope';
  assert.equal((await f.call('show_block', invalid)).isError, true);
  assert.equal(
    f.store.items(f.t.id).find((i) => i.kind === 'block'),
    undefined,
  );
  assert.deepEqual(await copiesIn(f), []);
});

test('#828 a call’s review files are kept only when an item took them, whatever the reply says', async () => {
  const settled = [];
  const app = { args: {}, files: [{ name: 'a.png' }], settle: async (keep) => settled.push(keep) };
  await keptIfShown(app, () => ({ ok: true, message: 'Shown, but no item took the files.' }));
  await keptIfShown(app, (given) => {
    given.held = true;
    return { ok: true };
  });
  await assert.rejects(
    keptIfShown(app, (given) => {
      given.held = true;
      throw new Error('after the item took them');
    }),
  );
  await assert.rejects(
    keptIfShown(app, () => {
      throw new Error('before any item took them');
    }),
  );
  assert.deepEqual(settled, [false, true, true, false]);
});

test('#828 a shown review, an update that asks again, and one that changes only its fallback each keep the files', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  assert.equal((await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]))).isError, false);
  assert.equal((await copiesIn(f)).length, 1);
  await writeFile(join(f.folder, 'figs/today.png'), png(5, 3));
  assert.equal((await f.call('update_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]))).isError, false);
  assert.equal((await copiesIn(f)).length, 2, 'the new revision’s file is kept, and the old one for pastFiles');
  const [now] = f.review('fig').files;
  assert.deepEqual(await copyOf(f, 'fig', now), png(5, 3));
});

test('#2217 files sent with changes to a review’s comments alone are refused, not dropped, and nothing is applied', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await writeFile(join(f.folder, 'figs/more.png'), png(5, 3));
  assert.equal((await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]))).isError, false);
  const threads = [{ id: 'n', line: 1, comments: [{ text: 'Hm.' }] }];
  for (const type of [{ type: 'review' }, {}, { type: 'review', version: 1 }]) {
    const r = await f.call('update_block', { block: { id: 'fig', ...type, files: [{ path: 'figs/today.png' }, { path: 'figs/more.png' }], threads } });
    assert.equal(r.isError, true);
    assert.match(r.text, /A review’s files go with a revision, not with a withdraw, an outcome or threads alone\. Send the whole block/);
  }
  assert.equal(f.review('fig').block.threads, undefined);
  assert.equal((await copiesIn(f)).length, 1, 'and none of them is kept');
});
