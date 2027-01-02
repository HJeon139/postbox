// A reviewer’s comment on a picture of a Markdown review, placed by the picture’s name: it goes on that picture’s line,
// and where that isn’t one line, the refusal says how to place it and that no verdict was saved.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { picturePlacer } from '../server/review-picture-place.mjs';
import { png } from './png.mjs';
import { reviewIn } from './review-item.mjs';
import { textOf } from './review-pictures-revised-room.mjs';
import { room } from './review-pictures-room.mjs';

const figures = { 'chart.png': png(40, 30), 'old.png': png(30, 20) };

/** alpha’s review of gamma’s draft. @param {any} f @param {any} args */
const reviewed = (f, args) =>
  f.during('alpha', async (/** @type {any} */ c) => {
    const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', revision: f.item().revision ?? 1, ...args });
    c.text('Reviewed.');
    return { ok: !out.result.isError, text: textOf(out) };
  });
const asks = (/** @type {any} */ place) => ({ verdict: 'request_changes', comments: [{ ...place, text: 'The axis has no unit.' }] });

test('a comment placed on a picture’s file name goes on the line that shows it, with its verdict', async () => {
  const f = await room(figures, undefined, { author: 'gamma' });
  const lines = f.item().block.content.split('\n');
  const r = await reviewed(f, asks({ anchor: 'old.png' }));
  assert.ok(r.ok, r.text);
  assert.match(r.text, /Your comment on old\.png is on line \d+, which shows it\./);
  const [thread] = reviewIn(f.rt, f.t.id, 'viz').block.threads;
  assert.match(lines[thread.line - 1], /old\.png/);
  assert.equal(thread.anchor, undefined);
  assert.equal(f.item().reviews.at(-1).verdict, 'request_changes');
});

test('one that names no single line is refused, with how to place it and that the verdict wasn’t saved', async () => {
  const f = await room(figures, undefined, { author: 'gamma' });
  await f.edit('![c](figs/chart.png)\n\n```md\n![o](figs/old.png)\n```\n`![o](old.png)`\n![c](chart.png "Again")', ['chart.png', 'old.png'], 'gamma');
  await f.idle();
  const before = JSON.stringify([f.item(), f.turnsOf('gamma').length]);
  for (const [place, why] of /** @type {const} */ ([
    [{ anchor: 'chart.png' }, /chart\.png is on lines 1 and 7: give the one you mean as line\./],
    [{ anchor: 'old.png' }, /give line, the number of the draft’s line it’s about, such as line: 1, in place of anchor\./],
    [{ anchor: 'the axis' }, /give line, the number/],
  ])) {
    const r = await reviewed(f, asks(place));
    assert.ok(!r.ok, r.text);
    assert.match(r.text, why);
    assert.match(r.text, /Your verdict wasn’t saved either/);
  }
  assert.equal(JSON.stringify([f.item(), f.turnsOf('gamma').length]), before, 'no comment, no verdict, and its author isn’t woken');
  const r = await reviewed(f, { comments: [{ anchor: 'the axis', text: 'x' }] });
  assert.doesNotMatch(r.text, /verdict/, 'none was sent');
});

/** Where a comment naming old.png lands in this draft, or null. @param {string} content @param {any[]} [files] */
const landsOn = (content, files = [{ name: 'old.png', ref: 'figs/old.png', sha256: 'a', type: 'image/png' }], anchor = 'old.png') =>
  picturePlacer({ id: 'it_1', files, block: { format: 'markdown', content } }).placed({ anchor, text: 'x' }).line ?? null;

test('only a line where the page draws the picture counts', () => {
  for (const [content, line] of /** @type {const} */ ([
    ['a\n\n![see [1]](figs/old.png "Old")', 3],
    ['|a|b|\n|---|---|\n|1|![o](old.png)|', 3],
    ['- a\n- ![o](old.png)\n', 2],
    ['> ```md\n> ![o](old.png)\n> ```', null],
    ['- x\n\n  ```md\n  ![o](old.png)\n  ```\n\n![o](old.png)', 7],
    ['\\![o](old.png)', null],
    ['`![o](old.png)`', null],
    ['![o](https://example.com/old.png)', null],
    ['data-sl="9" data-name="old.png"', null],
  ]))
    assert.equal(landsOn(content), line, content);
  const named = [
    { name: 'chart.png', ref: 'chart.png', sha256: 'a', type: 'image/png' },
    { name: 'before.png', ref: 'a/chart.png', sha256: 'b', type: 'image/png' },
    { name: 'my "best" one.png', ref: null, sha256: 'c', type: 'image/png' },
  ];
  assert.equal(landsOn('![b](a/chart.png)', named, 'chart.png'), null, 'another file with the same last part isn’t it');
  assert.equal(landsOn('![b](a/chart.png)', named, 'before.png'), 1);
  assert.equal(landsOn('![b](my "best" one.png)', named, 'my "best" one.png'), 1);
});

test('a long line of unclosed brackets is drawn once for a call, and doesn’t hold the server', () => {
  const placer = picturePlacer({
    id: 'it_1',
    files: [{ name: 'old.png', ref: null, sha256: 'a', type: 'image/png' }],
    block: { format: 'markdown', content: '!['.repeat(100_000) },
  });
  const start = performance.now();
  for (let i = 0; i < 50; i++) placer.placed({ anchor: 'old.png', text: 'x' });
  // It took 15 s with a pattern that looked for each label’s end.
  assert.ok(performance.now() - start < 2000);
});
