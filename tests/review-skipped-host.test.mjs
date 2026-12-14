// #2219 on a host: a file its review can’t take is skipped as one here is (tests/review-skipped.test.mjs). The host’s
// daemon reads the files (inlineReviewFiles) and sends a bad one as its name, its path and a code for why, never words
// of its own; Postbox checks the rest and says why.

import assert from 'node:assert/strict';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { inlineReviewFiles } from '../server/remote/host/broker-files.mjs';
import { encodedBytes, REMOTE_LIMITS, toolRoute } from '../shared/remote-protocol.mjs';
import * as arrange from './arrange.mjs';
import { copiesIn, fromHost, png, reviewBlock, setup } from './review-files-fixture.mjs';

const MiB = 1024 * 1024;
const ZIP = Buffer.from('PK\x03\x04 not an image');
/** What an agent on a host hears and Postbox keeps: the call read by the daemon there, then applied here. */
async function viaHost(f, name, args) {
  const r = await inlineReviewFiles(f.folder, args);
  assert.ok(r.ok, JSON.stringify(r));
  return { sent: r.args, reply: await fromHost(f, name, r.args) };
}

test('#2219 each bad file from a host is skipped with the words one here gets, and the agent waits for that answer', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  await writeFile(join(f.folder, 'figs/clip.zip'), ZIP);
  await writeFile(join(f.folder, 'figs/big.png'), png(4, 3, 5 * MiB));
  await writeFile(join(f.root, 'secret.png'), png(4, 3));
  await symlink(join(f.root, 'secret.png'), join(f.folder, 'figs/link.png'));
  await mkdir(join(f.folder, 'figs/folder.png'));
  const bad = ['clip.zip', 'gone.png', 'big.png', 'link.png', 'folder.png', 'my clip.gif'].map((n) => ({ path: `figs/${n}` }));
  const args = (id) => reviewBlock(id, [{ path: 'figs/a.png' }, ...bad, { name: 'a.png', path: 'figs/a.png' }, { path: 'ninth.png' }]);
  assert.equal(toolRoute('show_block', await args('x')), 'ask');
  const here = await f.call('show_block', await args('here'));
  const { reply } = await viaHost(f, 'show_block', await args('there'));
  assert.equal(reply.ok, true, reply.text);
  // The two it words for a host: what a review takes from one, and how large.
  const line = (text, name) => text.split('\n').find((l) => l.includes(name));
  const both = (text) => text.split('\n').filter((l) => !/clip\.zip|big\.png/.test(l));
  assert.deepEqual(both(reply.text), both(here.text.replace('here', 'there')));
  assert.match(line(reply.text, 'clip.zip'), /It isn’t a PNG, JPEG, GIF, WebP, AVIF or SVG image/);
  assert.match(
    line(reply.text, 'big.png'),
    /It’s over 5 MiB, the most a picture from a remote host can be, and a remote host can’t send a video yet\. Send a smaller picture\.$/,
  );
  assert.equal(reply.text.split('\n').length, 9, 'shown, and the 8 bad ones');
  const bare = (id) =>
    f
      .review(id)
      .files.slice(0, 1)
      .map(({ copy, ...x }) => x);
  assert.deepEqual(bare('there'), bare('here'));
});

test('#2219 files past what one call from a host carries are skipped, and the ones that fit are taken', async () => {
  const f = await setup();
  for (let i = 0; i < 4; i++) await writeFile(join(f.folder, `figs/m${i}.png`), png(4, 3, 4.5 * MiB));
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  const files = ['m0.png', 'm1.png', 'm2.png', 'a.png'].map((n) => ({ path: `figs/${n}` }));
  const { sent, reply } = await viaHost(f, 'show_block', await reviewBlock('fig', files));
  assert.ok(encodedBytes({ type: 'tool', turn: 't'.repeat(128), id: 'x'.repeat(128), name: 'update_block', args: sent }) <= REMOTE_LIMITS.lineBytes);
  assert.equal(reply.ok, true, reply.text);
  assert.deepEqual(
    f.review('fig').files.map((x) => x.name),
    ['m0.png', 'm1.png', 'a.png'],
  );
  assert.match(reply.text, /\nSkipped “m2\.png”: With the files before it, it’s over what one call from a host can carry, about 12 MB\. Send a smaller one/);
});

test('#2219 a reason only comes from Postbox: a host’s words, or a code Postbox doesn’t know, never show', async () => {
  const f = await setup();
  for (const skip of ['/Users/me/secret', 'constructor', 7]) {
    const r = await fromHost(f, 'show_block', await reviewBlock(`x${String(skip).length}`, [{ name: 'a.png', path: 'a.png', skip }]));
    assert.equal(r.ok, true, r.text);
    assert.match(r.text, /Skipped “a\.png”: It didn’t arrive whole from the host\. Send it again\.$/);
  }
});

test('#2219 a host’s video is skipped, saying what it can send, and its words for a large file say the same', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/clip.mp4'), Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom'), Buffer.alloc(100)]));
  const { reply } = await viaHost(f, 'show_block', await reviewBlock('fig', [{ path: 'figs/clip.mp4' }]));
  assert.match(reply.text, /\nSkipped “clip\.mp4”: A remote host can’t send a video yet\. Send a picture\.$/);
});

test('#2219 a host is sent nine good files: the ninth isn’t read or sent', async () => {
  const f = await setup();
  for (let i = 0; i < 9; i++) await writeFile(join(f.folder, `figs/f${i}.png`), png(4 + i, 3));
  const opened = [];
  const nine = Array.from({ length: 9 }, (_, i) => ({ path: `figs/f${i}.png` }));
  const r = await inlineReviewFiles(f.folder, await reviewBlock('fig', nine), { beforeOpen: (real) => void opened.push(real.split('/').at(-1)) });
  assert.ok(r.ok);
  assert.deepEqual(
    opened,
    Array.from({ length: 8 }, (_, i) => `f${i}.png`),
  );
  assert.deepEqual(r.args.block.files[8], { name: 'f8.png', path: 'figs/f8.png' });
});

test('#2219 with files that fill the call and thousands more with very long paths, the call still goes, and the rest are skipped', async () => {
  const f = await setup();
  for (let i = 0; i < 4; i++) await writeFile(join(f.folder, `figs/m${i}.png`), png(4, 3, 4 * MiB));
  const big = Array.from({ length: 4 }, (_, i) => ({ path: `figs/m${i}.png` }));
  const long = Array.from({ length: 5000 }, (_, i) => ({ path: `${'é'.repeat(5000)}/${i}.png` }));
  const { sent, reply } = await viaHost(f, 'show_block', await reviewBlock('fig', [...big, ...long]));
  assert.ok(encodedBytes({ type: 'tool', turn: 't'.repeat(128), id: 'x'.repeat(128), name: 'update_block', args: sent }) <= REMOTE_LIMITS.lineBytes);
  assert.equal(reply.ok, true, reply.text);
  assert.deepEqual(
    f.review('fig').files.map((x) => x.name),
    ['m0.png', 'm1.png'],
  );
  assert.match(reply.text, /Skipped “m2\.png”: With the files before it/);
  assert.match(reply.text, /\nSkipped 4,982 more files: A review takes 8 files\.$/);
});

test('#2219 a Stop while a host’s files are stored refuses its call, and no copy is left', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  arrange.diskOf(f.rt, async () => {
    f.rt.stop(f.se.id, { by: 'you' });
    return { bsize: 1, bavail: 1024 ** 4 };
  });
  const { reply } = await viaHost(f, 'show_block', await reviewBlock('fig', [{ path: 'figs/a.png' }]));
  assert.equal(reply.ok, false, reply.text);
  assert.equal(f.review('fig'), undefined);
  assert.deepEqual(await copiesIn(f), []);
});

test('#2219 a host’s files past 20 MiB together are skipped, and a smaller one after them is still taken', async () => {
  const f = await setup();
  const file = (name, pad) => ({ name, path: name, base64: png(4, 3, pad).toString('base64') });
  const files = [...[0, 1, 2, 3, 4].map((i) => file(`m${i}.png`, 4.5 * MiB)), file('small.png', 0)];
  const r = await fromHost(f, 'show_block', await reviewBlock('fig', files));
  assert.equal(r.ok, true, r.text);
  assert.deepEqual(
    f.review('fig').files.map((x) => x.name),
    ['m0.png', 'm1.png', 'm2.png', 'm3.png', 'small.png'],
  );
  assert.match(r.text, /Skipped “m4\.png”: With the files before it, it’s over 20 MiB, the most they can be together\./);
});
