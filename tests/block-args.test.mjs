// #2698: a block’s field sent beside `block` (a review’s files, mostly) was dropped without a word, so the review went
// out without its pictures and its author never knew. show_block and update_block now refuse one by name, locally,
// from a host, and in a host’s shim; any other extra goes by, as before.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { toolCall } from '../server/remote/host/shim-calls.mjs';
import { shimState } from '../server/remote/host/shim-state.mjs';
import { misplacedBlockArgs } from '../shared/block-args.mjs';
import { copiesIn, fromHost, png, reviewBlock, setup } from './review-files-fixture.mjs';

const FIGS = [{ path: 'figs/today.png' }];

/** The fixture, with figs/today.png in the agent’s folder. */
async function withPicture() {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  return f;
}

test('#2698 show_block with files beside the block is refused, naming files and where it goes, and shows nothing', async () => {
  const f = await withPicture();
  const r = await f.call('show_block', { ...reviewBlock('fig'), files: FIGS });
  assert.equal(r.isError, true, r.text);
  assert.match(r.text, /show_block has no top-level `files`: it goes inside `block`/);
  assert.match(r.text, /The block wasn’t shown\./);
  assert.equal(f.review('fig'), undefined);
  assert.deepEqual(await copiesIn(f), []);
});

test('#2698 update_block with files beside the block is refused, and the review keeps what it had', async () => {
  const f = await withPicture();
  assert.equal((await f.call('show_block', reviewBlock('fig', FIGS))).isError, false);
  const before = f.review('fig').block;
  const r = await f.call('update_block', { ...reviewBlock('fig', undefined, 'New text. ![Today](figs/today.png)'), files: FIGS });
  assert.equal(r.isError, true, r.text);
  assert.match(r.text, /update_block has no top-level `files`: it goes inside `block`/);
  assert.match(r.text, /The update wasn’t applied\./);
  assert.deepEqual(f.review('fig').block, before);
});

test('#2698 a host’s call with files beside the block is refused by Postbox too', async () => {
  const f = await withPicture();
  const reply = await fromHost(f, 'show_block', { ...reviewBlock('fig'), files: [{ name: 'today.png', base64: png(4, 3).toString('base64') }] });
  assert.equal(reply.ok, false);
  assert.match(reply.text, /show_block has no top-level `files`/);
  assert.equal(f.review('fig'), undefined);
});

test('#2698 a host’s shim refuses it in the call, and sends nothing to the daemon', (t) => {
  /** @type {string[]} */
  const out = [];
  t.mock.method(process.stdout, 'write', (/** @type {string} */ s) => {
    out.push(s);
    return true;
  });
  const sh = shimState('t1', /** @type {any} */ ({}));
  toolCall(sh, 7, { name: 'update_block', arguments: { block: { id: 'fig', outcome: 'Filed.' }, files: FIGS, withdraw: 'x' } });
  t.mock.restoreAll();
  const [answer] = out.map((s) => JSON.parse(s));
  assert.equal(answer.result.isError, true);
  assert.equal(
    answer.result.content[0].text,
    'update_block has no top-level `files` and `withdraw`: they go inside `block`, as block: { id, …, files, withdraw }. The update wasn’t applied.',
  );
  assert.equal(sh.pending.size, 0, 'nothing sent to the daemon');
});

test('#2698 files inside the block, a block with none, and an update of only its files still work', async () => {
  const f = await withPicture();
  assert.equal((await f.call('show_block', reviewBlock('plain'))).isError, false);
  assert.equal((await f.call('show_block', reviewBlock('fig', FIGS))).isError, false);
  assert.equal(f.review('fig').files.length, 1);
  await writeFile(join(f.folder, 'figs/today.png'), png(5, 3));
  const r = await f.call('update_block', reviewBlock('fig', FIGS));
  assert.equal(r.isError, false, r.text);
  assert.equal(f.review('fig').files.length, 1);
});

test('#2698 any other extra goes by as before, and so does a field beside the block that the block holds too', async () => {
  const f = await withPicture();
  for (const [id, extra] of [
    ['a', { description: 'Shows the figure.' }],
    ['b', { id: 'b' }],
  ]) {
    const r = await f.call('show_block', { ...reviewBlock(id), ...extra });
    assert.equal(r.isError, false, r.text);
  }
  const r = await f.call('update_block', { ...reviewBlock('a', FIGS), files: FIGS, note: 'x' });
  assert.equal(r.isError, false, r.text);
});

test('#2698 update_app with files alone, beside its id as its schema says, still keeps the code', async () => {
  const f = await withPicture();
  await writeFile(join(f.folder, 'data.csv'), 'a,b\n1,2\n');
  const shown = await f.call('show_app', { id: 'chart', title: 'Chart', code: '<p>Hi</p>' });
  assert.equal(shown.isError, false, shown.text);
  const r = await f.call('update_app', { id: 'chart', files: [{ path: 'data.csv' }] });
  assert.equal(r.isError, false, r.text);
  const app = f.store.pending.app('chart');
  assert.equal(app.versions.at(-1).code, '<p>Hi</p>');
  assert.deepEqual(
    app.versions.at(-1).files.map((/** @type {{ name: string }} */ x) => x.name),
    ['data.csv'],
  );
});

test('#2698 a call with no block at all, its fields sent flat, is refused naming them', () => {
  const text = misplacedBlockArgs('show_block', { id: 'fig', type: 'review', files: [] });
  assert.equal(
    text,
    'show_block has no top-level `id`, `type` and `files`: they go inside `block`, as block: { id, …, id, type, files }. The block wasn’t shown.',
  );
  assert.equal(misplacedBlockArgs('update_block', { block: 'not an object', outcome: 'Filed.' })?.startsWith('update_block has no top-level `outcome`'), true);
});
