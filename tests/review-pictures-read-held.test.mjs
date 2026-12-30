// A read gives a picture no answer carries (an SVG, or one past what a model takes) by the path of its copy. The
// reader’s turn holds that copy from then on, as it holds those it named at its start, so opening it raises no
// permission card (#2731; designs/architecture/review-pictures.md, “Reads”), and nothing else comes through.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { grantedRead } from '../server/review-picture-grants.mjs';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');
const textOf = (/** @type {any} */ out) => out.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');

test('#2731 a reader not asked to review gets an SVG’s path from its read, and its turn holds that copy: no card', async () => {
  // gamma shows it; alpha isn’t asked, so its turn named none of the review’s files at its start.
  const f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG }, undefined, { author: 'gamma' });
  /** @type {string} */
  let path = '';
  await f.during('alpha', async (/** @type {any} */ c) => {
    const turn = f.rt.turns.get(f.sa.id);
    assert.equal(turn.pictureReads, undefined, 'it holds nothing before it reads');
    path = /- plan\.svg: (\S+)/.exec(textOf(await f.mcp(c, f.sa, 'read_message', { id: 'viz' })))?.[1] ?? '';
    assert.match(path, /\.typed\//);
    assert.equal(grantedRead(turn, 'Read', { file_path: path }), true, 'its Read is allowed without a card');
    assert.deepEqual([...turn.pictureReads.keys()], [path], 'and only that copy: the PNG came in the answer');
    assert.deepEqual(c.readFiles ?? [], [], 'with no rule added to a process that already runs');
    assert.equal(grantedRead(turn, 'Read', { file_path: join(path, '..', 'other.svg') }), false, 'no other path is');
    assert.equal(grantedRead(turn, 'Edit', { file_path: path }), false, 'nor another tool');
    assert.equal(grantedRead(f.rt.turns.get(f.sb.id), 'Read', { file_path: path }), false, 'nor another session');
    c.text('Read.');
  });
  assert.equal(grantedRead(f.rt.turns.get(f.sa.id), 'Read', { file_path: path }), false, 'nor any turn once this one ended');
});

test('#2731 a read on a host holds nothing: its answer gives no path here', async () => {
  const { withReviewPictures } = await import('../server/review-picture-reads.mjs');
  const f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG }, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const se = f.rt.s.sessions[f.sa.id];
    const turn = { ...f.rt.turns.get(f.sa.id), remote: { hostId: 'h1' } };
    const out = await withReviewPictures(f.rt, se, turn, { id: 'viz' }, f.rt.memory.readMessage(se, { id: 'viz' }), { hostImages: true });
    assert.doesNotMatch(out.message, /\.typed\//);
    assert.equal(turn.pictureReads, undefined);
    c.text('Read.');
  });
});

test('#2731 a link put where a held copy was isn’t read without a card', async () => {
  const { rename, symlink } = await import('node:fs/promises');
  const f = await room({ 'plan.svg': SVG }, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const turn = f.rt.turns.get(f.sa.id);
    const path = /- plan\.svg: (\S+)/.exec(textOf(await f.mcp(c, f.sa, 'read_message', { id: 'viz' })))?.[1] ?? '';
    assert.equal(grantedRead(turn, 'Read', { file_path: path }), true);
    await rename(path, `${path}.moved`);
    await symlink(join(f.root, 'data', 'events.jsonl'), path);
    assert.equal(grantedRead(turn, 'Read', { file_path: path }), false, 'a link at its path leads nowhere without a card');
    c.text('Read.');
  });
});

test('#2731 a tidy that waited on the store leaves a copy a turn was let open meanwhile', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { existsSync } = await import('node:fs');
  const { tidyTyped } = await import('../server/review-picture-grants.mjs');
  const f = await room({ 'plan.svg': SVG }, undefined, { author: 'gamma' });
  await writeFile(join(f.root, 'work', 'figs', 'plan.svg'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>'));
  await f.edit('![plan.svg](figs/plan.svg)\nRevised.', ['plan.svg']);
  await f.idle();
  const args = { id: 'viz', version: 1, pictures: ['plan.svg'] };
  const pathIn = (/** @type {any} */ out) => /- plan\.svg: (\S+)/.exec(textOf(out))?.[1] ?? '';
  // Revision 1’s copy is made by a first read, and no turn holds it once that turn ends.
  const path = await f.during('alpha', async (/** @type {any} */ c) => {
    const out = await f.mcp(c, f.sa, 'read_message', args);
    c.text('Read.');
    return pathIn(out);
  });
  assert.equal(existsSync(path), true);
  // A tidy decides it may go, then waits on the store; a read gives it to a turn meanwhile.
  const real = f.rt.store.flush.bind(f.rt.store);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((ok) => (release = () => ok(undefined)));
  f.rt.store.flush = async () => {
    await gate;
    return real();
  };
  await f.during('alpha', async (/** @type {any} */ c) => {
    const tidied = tidyTyped(f.rt.store, f.t.id, f.item().id);
    assert.equal(pathIn(await f.mcp(c, f.sa, 'read_message', args)), path);
    release();
    await tidied;
    assert.equal(existsSync(path), true, 'the copy the turn holds is still there');
    assert.equal(grantedRead(f.rt.turns.get(f.sa.id), 'Read', { file_path: path }), true);
    c.text('Read.');
  });
  f.rt.store.flush = real;
});
