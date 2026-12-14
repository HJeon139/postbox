// #780 on a host: a review block’s files come from the host’s broker as { name, path, base64 } (note as_BkHPLMds v3,
// §2, “Remote hosts”), and the laptop stores them through the same checks as a local agent’s (storeReviewFiles):
// type and dimensions by content, the ref kept from the path. The base64 is bounded by its length and alphabet
// before Postbox decodes it, so a host can’t make Postbox decode more than one image’s worth.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REVIEW_IMAGES } from '../shared/limits.mjs';
import * as arrange from './arrange.mjs';
import { copyOf, fromHost, png, reviewBlock, setup } from './review-files-fixture.mjs';
import { reviewIn } from './review-item.mjs';

const b64 = (s) => Buffer.from(s).toString('base64');

test('#780 a host’s base64 review file is stored as a local one is: type, dimensions and the ref from its path', async () => {
  const f = await setup();
  const r = await fromHost(
    f,
    'show_block',
    await reviewBlock('fig', [{ name: 'today.png', path: 'figs/today.png', base64: png(640, 480).toString('base64') }]),
  );
  assert.equal(r.ok, true, r.text);
  const [kept] = f.review('fig').files;
  assert.deepEqual(
    { ...kept, copy: typeof kept.copy, sha256: typeof kept.sha256 },
    {
      name: 'today.png',
      ref: 'figs/today.png',
      copy: 'string',
      sha256: 'string',
      size: png(640, 480).length,
      type: 'image/png',
      width: 640,
      height: 480,
      moves: false,
    },
  );
  assert.deepEqual(await copyOf(f, 'fig', kept), png(640, 480));
  const u = await fromHost(
    f,
    'update_block',
    await reviewBlock('fig', [{ name: 'today.png', path: './figs/today.png', base64: png(8, 8).toString('base64') }]),
  );
  assert.equal(u.ok, true, u.text);
  assert.deepEqual(
    f.review('fig').files.map((x) => [x.ref, x.width]),
    [[null, 8]],
    'an update’s files replace the list; a path that isn’t plain keeps no ref',
  );
});

test('#2219 a host’s SVG is taken as a picture, and HTML named .svg or .png is skipped, naming what a review takes', async () => {
  const f = await setup();
  const send = async (name, body) => fromHost(f, 'show_block', await reviewBlock(`x-${name}`, [{ name, path: `figs/${name}`, base64: b64(body) }]));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>';
  assert.equal((await send('a.svg', svg)).text, 'Shown block x-a.svg.');
  assert.deepEqual(
    f.review('x-a.svg').files.map(({ type, width, height }) => [type, width, height]),
    [['image/svg+xml', 4, 3]],
  );
  for (const name of ['b.svg', 'b.png']) {
    const r = await send(name, `<html><script>x()</script>${svg}</html>`);
    assert.equal(r.ok, true, name);
    assert.match(r.text, /Skipped .*PNG, JPEG, GIF, WebP, AVIF or SVG/, name);
    assert.deepEqual(f.review(`x-${name}`).files, [], name);
  }
});

test('#780 a host’s base64 one block over an image’s limit is skipped before Postbox decodes it', async () => {
  const f = await setup();
  const at = 4 * Math.ceil(REVIEW_IMAGES.reviewImageBytes / 3);
  const over = 'A'.repeat(at + 4);
  const decoded = [];
  const from = Buffer.from;
  Buffer.from = function (...a) {
    if (a[0] === over) decoded.push(a[1]);
    return from.apply(Buffer, a);
  };
  let r;
  try {
    r = await fromHost(f, 'show_block', await reviewBlock('big', [{ name: 'big.png', path: 'big.png', base64: over }]));
  } finally {
    Buffer.from = from;
  }
  assert.match(r.text, /Skipped “big\.png”: It’s over 5 MiB/);
  assert.deepEqual(decoded, [], 'never decoded');
  assert.deepEqual(f.review('big').files, []);
  // At the length, it still decodes to more than the limit (3 bytes a block): skipped once decoded.
  const just = await fromHost(f, 'show_block', await reviewBlock('just', [{ name: 'just.png', path: 'just.png', base64: 'A'.repeat(at) }]));
  assert.match(just.text, /Skipped “just\.png”: It’s over 5 MiB/);
  assert.deepEqual(f.review('just').files, []);
});

test('#780 a host’s base64 with a character outside the alphabet, an = anywhere but its last one or two, or a length not a multiple of 4, is skipped', async () => {
  const f = await setup();
  const good = png(4, 3).toString('base64');
  for (const [i, base64] of [
    `${good.slice(0, -4)}AA!A`,
    `${good.slice(0, -4)}AAA`,
    `${good.slice(0, 4)}=${good.slice(5)}`,
    'ab=c',
    '=AAA',
    'A===',
    `${good.slice(0, -4)}AA==AAAA`,
    7,
  ].entries()) {
    const r = await fromHost(f, 'show_block', await reviewBlock(`bad${i}`, [{ name: 'a.png', path: 'a.png', base64 }]));
    assert.match(r.text, /Skipped “a\.png”: It didn’t arrive whole from the host/, String(base64).slice(0, 20));
    assert.deepEqual(f.review(`bad${i}`).files, []);
  }
});

test('#780 a local turn can’t hand Postbox base64: a file with no path is skipped, and nothing is stored', async () => {
  const f = await setup();
  const r = await f.call('show_block', await reviewBlock('fig', [{ name: 'today.png', base64: png(4, 3).toString('base64') }]));
  assert.match(r.text, /Skipped “today\.png”: It has no path/);
  assert.deepEqual(f.review('fig').files, []);
});

test('#780 a host’s refused review call is answered to the agent that waits for it, not told again at its next turn', async () => {
  const f = await setup();
  const told = [];
  arrange.onTell(f.rt, (_sessionId, text) => {
    told.push(text);
  });
  const r = await fromHost(f, 'show_block', await reviewBlock('svg', 'a.png'));
  assert.equal(r.ok, false);
  assert.match(r.text, /files is a list/);
  assert.deepEqual(
    told.filter((t) => /didn’t go through/.test(t)),
    [],
    'it waited for this answer (toolRoute), so no note follows',
  );
});

test('#825 a host app’s data file is kept as a local one is: its name, SHA-256 and size, nothing more', async () => {
  const f = await setup();
  const app = { id: 'chart', title: 'Chart', code: '<p>x</p>', files: [{ name: 'data.csv', base64: b64('a,b\n1,2\n') }] };
  const r = await fromHost(f, 'show_app', app);
  assert.equal(r.ok, true, r.text);
  const [kept] = f.rt.store.pending.app('chart').versions[0].files;
  assert.deepEqual(Object.keys(kept).sort(), ['name', 'sha256', 'size']);
  assert.equal(kept.size, 8);
});

test('#2213 a host author’s revision files the one it replaced, with the threads started on it', async () => {
  const f = await setup();
  const block = { id: 'plan', type: 'review', version: 1, format: 'markdown', content: 'One.\nTwo.', fallback: 'The plan' };
  const threads = [{ id: 'own-1', status: 'open', line: 2, comments: [{ author: `@${f.se.handle}`, text: 'Keep?' }] }];
  assert.equal((await fromHost(f, 'show_block', { block: { ...block, threads } })).ok, true);
  const r = await fromHost(f, 'update_block', { block: { ...block, content: 'New.\nOne.\nTwo.', threads } });
  assert.equal(r.ok, true, r.text);
  const { past } = reviewIn(f.rt, f.t.id, 'plan');
  assert.deepEqual(
    past.map((p) => [p.revision, p.threads]),
    [[1, [{ id: 'own-1', line: 2 }]]],
  );
});
