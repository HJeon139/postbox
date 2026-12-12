// #2219 on a host: a file its review can’t take is skipped as one here is (tests/review-skipped.test.mjs). The host’s
// daemon reads the files (inlineReviewFiles) and sends a bad one as its name, its path and a code for why, never words
// of its own; Postbox checks the rest and says why.

import assert from 'node:assert/strict';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { inlineReviewFiles } from '../server/remote/host/broker-files.mjs';
import { encodedBytes, REMOTE_LIMITS, toolRoute } from '../shared/remote-protocol.mjs';
import { fromHost, png, reviewBlock, setup } from './review-files-fixture.mjs';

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
  assert.equal(toolRoute('show_block', args('x')), 'ask');
  const here = await f.call('show_block', args('here'));
  const { reply } = await viaHost(f, 'show_block', args('there'));
  assert.equal(reply.ok, true, reply.text);
  assert.equal(reply.text, here.text.replace('here', 'there'));
  assert.equal(reply.text.split('\n').length, 9, 'shown, and the 8 bad ones');
  assert.deepEqual(f.review('there').files, f.review('here').files);
  assert.deepEqual(f.review('there').skipped, f.review('here').skipped);
});

test('#2219 files past what one call from a host carries are skipped, and the ones that fit are taken', async () => {
  const f = await setup();
  for (let i = 0; i < 4; i++) await writeFile(join(f.folder, `figs/m${i}.png`), png(4, 3, 4.5 * MiB));
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  const files = ['m0.png', 'm1.png', 'm2.png', 'a.png'].map((n) => ({ path: `figs/${n}` }));
  const { sent, reply } = await viaHost(f, 'show_block', reviewBlock('fig', files));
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
    const r = await fromHost(f, 'show_block', reviewBlock(`x${String(skip).length}`, [{ name: 'a.png', path: 'a.png', skip }]));
    assert.equal(r.ok, true, r.text);
    assert.match(r.text, /Skipped “a\.png”: It didn’t arrive whole from the host\. Send it again\.$/);
  }
});
