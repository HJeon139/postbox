// A file a review can’t take is skipped, and the review shows with the rest (#2219, designs/architecture/review-media.md,
// “One bad file is skipped”): the agent’s answer names it and why, the item keeps its name and why for its place in the
// draft, and no path of it reaches the page unless the draft names the file by that path.

import assert from 'node:assert/strict';
import { chmod, mkdir, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { copiesIn, png, reviewBlock, setup } from './review-files-fixture.mjs';

const ZIP = Buffer.from('PK\x03\x04 not an image');
const MiB = 1024 * 1024;

/** A fixture with three good figures, figs/a.png to figs/c.png, and figs/clip.zip. */
async function withFigures() {
  const f = await setup();
  for (const [name, w] of [
    ['a', 4],
    ['b', 5],
    ['c', 6],
  ])
    await writeFile(join(f.folder, `figs/${name}.png`), png(w, 3));
  await writeFile(join(f.folder, 'figs/clip.zip'), ZIP);
  return f;
}
const paths = (...names) => names.map((n) => ({ path: `figs/${n}` }));
/** The names of the files a review took, and what it skipped, each with its why. */
const taken = (f, id) => f.review(id).files.map((x) => x.name);
const skipped = (f, id) => Object.fromEntries((f.review(id).skipped ?? []).map((x) => [x.name, x.why]));

test('#2219 a review that names a ZIP shows with its other three files, and the answer names the ZIP and why on one line', async () => {
  const f = await withFigures();
  const r = await f.call('show_block', await reviewBlock('fig', paths('a.png', 'clip.zip', 'b.png', 'c.png')));
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(taken(f, 'fig'), ['a.png', 'b.png', 'c.png']);
  const why =
    'It isn’t a PNG, JPEG, GIF, WebP, AVIF or SVG picture, or an MP4, MOV, WebM or MKV video (Postbox checks its bytes, not its name). Send one of those instead.';
  assert.deepEqual(r.text.split('\n'), ['Shown block fig.', `Skipped “clip.zip”: ${why}`]);
  assert.deepEqual(skipped(f, 'fig'), { 'clip.zip': why });
});

test('#2219 each file that can’t be read is skipped with its own reason, and no reason holds a path', async () => {
  const f = await withFigures();
  await writeFile(join(f.root, 'secret.png'), png(4, 3));
  await symlink(join(f.root, 'secret.png'), join(f.folder, 'figs/link.png'));
  await mkdir(join(f.folder, 'figs/folder.png'));
  await writeFile(join(f.folder, 'figs/big.png'), png(4, 3));
  await truncate(join(f.folder, 'figs/big.png'), 100 * MiB + 1);
  await writeFile(join(f.folder, 'figs/wide.png'), png(8193, 1));
  await writeFile(join(f.folder, 'figs/locked.png'), png(4, 3));
  await chmod(join(f.folder, 'figs/locked.png'), 0o000);
  const files = [...paths('a.png', 'gone.png', 'link.png', 'folder.png', 'big.png', 'wide.png', 'locked.png'), { path: join(f.root, 'secret.png') }];
  const r = await f.call('show_block', await reviewBlock('fig', files));
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(taken(f, 'fig'), ['a.png']);
  const outside = 'It’s outside its agent’s folders, so Postbox didn’t read it. Copy it into one of them, then send it again.';
  assert.deepEqual(skipped(f, 'fig'), {
    'gone.png': 'There’s no file at its path. Check the path, then send it again.',
    'link.png': outside,
    'folder.png': 'It’s a folder, a pipe or something else that isn’t a file. Send the file itself.',
    'big.png': 'It’s over 100 MiB, the most one file can be. Send a smaller one.',
    'wide.png': 'It’s 8,193 × 1 px, and an image can be at most 8,192 px on a side. Scale it down and send it again.',
    'locked.png': 'Postbox couldn’t open it. Check that its permissions let you read it, then send it again.',
    'secret.png': outside,
  });
  assert.ok(!JSON.stringify(f.review('fig')).includes(f.root), 'nothing the page gets holds a path on this computer');
});

test('#2219 files here have no limit together, and one can be 100 MiB', async () => {
  const f = await withFigures();
  for (let i = 0; i < 5; i++) await writeFile(join(f.folder, `figs/m${i}.png`), png(4 + i, 3, 4.5 * MiB));
  await writeFile(join(f.folder, 'figs/most.png'), png(4, 3));
  await truncate(join(f.folder, 'figs/most.png'), 100 * MiB);
  const r = await f.call('show_block', await reviewBlock('fig', paths('m0.png', 'm1.png', 'm2.png', 'm3.png', 'm4.png', 'most.png')));
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(taken(f, 'fig'), ['m0.png', 'm1.png', 'm2.png', 'm3.png', 'm4.png', 'most.png']);
});

test('#2219 a review whose every file is bad still shows', async () => {
  const f = await withFigures();
  const r = await f.call('show_block', await reviewBlock('fig', paths('clip.zip', 'gone.png')));
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(taken(f, 'fig'), []);
  assert.deepEqual(Object.keys(skipped(f, 'fig')), ['clip.zip', 'gone.png']);
});

test('#2219 a file whose name can’t be used is skipped, saying which characters a name can have; one with no path says so', async () => {
  const f = await withFigures();
  await writeFile(join(f.folder, 'figs/my clip.gif'), png(4, 3));
  const unpathed = [{ name: 'today.png' }, 42, null, { name: { toString: 1 }, path: 'figs/a.png' }];
  const r = await f.call('show_block', await reviewBlock('fig', [...paths('my clip.gif'), { name: 'a"b.png', path: 'figs/a.png' }, ...unpathed]));
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(taken(f, 'fig'), ['a.png'], 'a name that isn’t text is left out, as if none was given');
  const rule =
    'Its name can’t be used. A name has only letters, digits, dots, hyphens and underscores, up to 64, and starts with a letter or a digit. Rename it, then send it again.';
  assert.equal(skipped(f, 'fig')['my clip.gif'], rule);
  assert.equal(skipped(f, 'fig')['a"b.png'], rule);
  assert.equal(skipped(f, 'fig')['today.png'], 'It has no path. Give the path to the file, then send it again.');
  assert.match(r.text, /\nSkipped a file with no name: It has no path\./);
});

test('#2219 of two files with one name, the first that can be taken is, and the answer says the other was skipped', async () => {
  const f = await withFigures();
  const r = await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/a.png' }, { name: 'a.png', path: 'figs/b.png' }]));
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(
    f.review('fig').files.map((x) => [x.name, x.width]),
    [['a.png', 4]],
  );
  assert.match(r.text, /\nSkipped “a\.png”: Another file sent with it has the same name\. Give each its own name, then send it again\.$/);
});

test('#2219 of 10 files, the first 8 are looked at and the other 2 are skipped by name; a list of thousands is kept short', async () => {
  const f = await setup();
  for (let i = 0; i < 10; i++) await writeFile(join(f.folder, `figs/f${i}.png`), png(4 + i, 3));
  const ten = Array.from({ length: 10 }, (_, i) => ({ path: `figs/f${i}.png` }));
  const r = await f.call('show_block', await reviewBlock('ten', ten));
  assert.equal(r.isError, false, r.text);
  assert.equal(taken(f, 'ten').length, 8);
  const past = 'A review takes 8 files, and this one came after them. Send it in another review.';
  assert.deepEqual(skipped(f, 'ten'), { 'f8.png': past, 'f9.png': past });
  assert.match(r.text, /Skipped “f8\.png”.*\nSkipped “f9\.png”/);
  // The first 8 are looked at, bad or not: a later one never takes a bad one’s place.
  await f.call('show_block', await reviewBlock('bad', [{ path: 'figs/gone.png' }, ...ten]));
  assert.deepEqual(taken(f, 'bad'), ['f0.png', 'f1.png', 'f2.png', 'f3.png', 'f4.png', 'f5.png', 'f6.png']);
  const many = await f.call(
    'show_block',
    await reviewBlock(
      'many',
      Array.from({ length: 5000 }, (_, i) => ({ path: `x${i}.png` })),
    ),
  );
  assert.equal(many.isError, false, many.text);
  assert.equal(f.review('many').skipped.length, 20, 'the item keeps 20');
  assert.match(many.text, /\nSkipped 4,980 more files: A review takes 8 files\.$/);
});

test('#2219 a skipped file the draft never names is only in the answer: its path isn’t kept; one it names by path keeps it', async () => {
  const f = await withFigures();
  await writeFile(join(f.root, 'secret.zip'), ZIP);
  const r = await f.call('show_block', await reviewBlock('fig', [...paths('clip.zip'), { path: '../secret.zip' }], 'See ![it](../secret.zip)'));
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(
    f.review('fig').skipped.map((x) => [x.name, x.ref]),
    [
      ['clip.zip', null],
      ['secret.zip', '../secret.zip'],
    ],
  );
});

test('#2219 a revision that sends a bad copy of a good file drops the old picture and says why; the next good one clears it', async () => {
  const f = await withFigures();
  await f.call('show_block', await reviewBlock('fig', paths('a.png'), '![A](figs/a.png)'));
  await writeFile(join(f.folder, 'figs/a.png'), ZIP);
  const bad = await f.call('update_block', await reviewBlock('fig', paths('a.png'), '![A](figs/a.png)'));
  assert.equal(bad.isError, false, bad.text);
  assert.match(bad.text, /\nSkipped “a\.png”: It isn’t a PNG/);
  assert.deepEqual(taken(f, 'fig'), []);
  assert.match(skipped(f, 'fig')['a.png'], /It isn’t a PNG/);
  // A revision that names no files keeps them, and the reason, as they were.
  await f.call('update_block', await reviewBlock('fig', undefined, '![A](figs/a.png) and more'));
  assert.equal(f.review('fig').revision, 3);
  assert.match(skipped(f, 'fig')['a.png'], /It isn’t a PNG/);
  await writeFile(join(f.folder, 'figs/a.png'), png(9, 9));
  const good = await f.call('update_block', await reviewBlock('fig', paths('a.png'), '![A](figs/a.png) and more'));
  assert.equal(good.isError, false, good.text);
  assert.deepEqual(taken(f, 'fig'), ['a.png']);
  assert.deepEqual(skipped(f, 'fig'), {}, 'the reason is gone');
  assert.ok(!good.text.includes('Skipped'));
});

test('#2219 a change in skipped files alone isn’t a revision: a waiting review takes it in place, and an answered one stays answered', async () => {
  const f = await withFigures();
  await f.call('show_block', await reviewBlock('fig', paths('a.png', 'clip.zip')));
  const again = await f.call('update_block', await reviewBlock('fig', paths('a.png', 'gone.png')));
  assert.equal(again.isError, false, again.text);
  assert.match(again.text, /^Updated the skipped files of fig; it waits on the person/);
  assert.equal(f.review('fig').revision ?? 1, 1);
  assert.deepEqual(Object.keys(skipped(f, 'fig')), ['gone.png']);
  assert.match((await f.call('update_block', await reviewBlock('fig', paths('a.png', 'gone.png')))).text, /^Nothing in fig changed/);
  const answer = { action: 'submit', values: { verdict: 'approve' }, read: true, revision: 1 };
  arrange.setItem(f.rt, f.t.id, f.review('fig').id, { answered: true, answer });
  const after = await f.call('update_block', await reviewBlock('fig', paths('a.png')));
  assert.equal(after.isError, false, after.text);
  assert.match(after.text, /^Updated the skipped files of fig; it’s accepted/);
  assert.equal(f.review('fig').answered, true);
  assert.deepEqual(skipped(f, 'fig'), {});
});

test('#2219 a name and a path of 10,000 characters are cut before they’re kept or answered, and neither breaks a line', async () => {
  const f = await withFigures();
  const long = `${'é'.repeat(99)}${'😀'.repeat(5000)}`;
  const r = await f.call(
    'show_block',
    await reviewBlock(
      'fig',
      [
        { name: long, path: long },
        { name: 'two\nlines‮.png', path: 'figs/a.png' },
      ],
      `![x](${long})`,
    ),
  );
  assert.equal(r.isError, false, r.text);
  const [cut, lines] = f.review('fig').skipped;
  assert.equal(cut.name, 'é'.repeat(99), 'no half character at the cut');
  assert.ok(cut.ref.length <= 200 && cut.why.length <= 200);
  assert.equal(lines.name, 'two lines.png');
  assert.equal(r.text.split('\n').length, 3);
  assert.ok(r.text.length < 1000);
});

test('#2219 files that isn’t a list, or an invalid block, is still refused whole, with nothing shown or kept on disk', async () => {
  const f = await withFigures();
  const list = await f.call('show_block', await reviewBlock('fig', 'figs/a.png'));
  assert.equal(list.isError, true);
  assert.equal(list.text, 'files is a list: [{ name?, path }].');
  const invalid = await reviewBlock('fig', paths('a.png', 'clip.zip'));
  invalid.block.format = 'nope';
  const r = await f.call('show_block', invalid);
  assert.equal(r.isError, true);
  assert.ok(!r.text.includes('Skipped'), r.text);
  assert.equal(f.review('fig'), undefined);
  assert.deepEqual(await copiesIn(f), []);
});

test('#2219 another agent that reads the review reads which files were skipped, and why', async () => {
  const f = await withFigures();
  await f.call('show_block', await reviewBlock('fig', paths('a.png', 'clip.zip')));
  const read = await f.call('read_message', { id: 'fig' });
  assert.match(read.text, /Files it was sent and shows without:\n- “clip\.zip”: It isn’t a PNG/);
  const line = arrange.describeItem(f.rt, f.review('fig'), null, 2000, null);
  assert.match(line, /“clip\.zip”: It isn’t a PNG/);
});

test('#2219 a file named with a macOS screenshot’s narrow space keeps the path the draft names it by', async () => {
  const f = await withFigures();
  const path = 'figs/Shot at 8.04\u202fPM.png';
  await writeFile(join(f.folder, path), png(4, 3));
  await f.call('show_block', await reviewBlock('fig', [{ path }], `![Shot](<${path}>)`));
  assert.deepEqual(
    f.review('fig').skipped.map((x) => [x.name, x.ref]),
    [['Shot at 8.04 PM.png', 'figs/Shot at 8.04 PM.png']],
  );
});
