// #780: the route a review’s image loads from (note as_BkHPLMds v3, §4). It serves only a file on that item, by its
// name and SHA-256, with the headers /api/files sends plus Cross-Origin-Resource-Policy: same-origin, so a page on
// another site can’t embed it. Anything else is a 404 that doesn’t say whether the item exists.

import assert from 'node:assert/strict';
import { readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import * as arrange from './arrange.mjs';
import { fakeRequest } from './fake-http.mjs';
import { png } from './review-files-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

process.env.POSTBOX_BACKENDS = 'mock';
const { start } = await import('../server/index.mjs');

const PORT = 4471;
let app;
let dir;
const get = (path) => fakeRequest(app.handle, { host: `127.0.0.1:${PORT}`, path });
before(async () => {
  dir = tempDir('pb-review-route-');
  app = await start({ port: PORT, dataDir: dir, fresh: true, demo: false, quiet: true, claudeHome: dir, listen: false });
});
after(async () => {
  await app.close();
});

/** A review item with one stored image, and another review with none. */
async function reviewWithImage() {
  const { rt } = app;
  rt.store.emit('project', { id: 'p1', name: 'P', folder: null });
  const p = rt.createPersona({ handle: `a${Math.random().toString(36).slice(2, 8)}` });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  const bytes = png(4, 3);
  const { sha256, size } = await rt.blobs.put(bytes);
  const file = { name: 'today.png', ref: 'figs/today.png', sha256, size, type: 'image/png', width: 4, height: 3 };
  const block = (id) => ({ id, type: 'review', version: 1, format: 'markdown', content: 'x', fallback: 'x' });
  const it = arrange.post(rt, t.id, { kind: 'block', valid: true, block: block('fig'), files: [file] });
  const other = arrange.post(rt, t.id, { kind: 'block', valid: true, block: block('other') });
  // Not a review, though it carries a file record: only a review’s files are served.
  const message = arrange.post(rt, t.id, { kind: 'message', text: 'x', files: [file] });
  // A block that isn’t a review, though it carries a file record: only a review’s files are served.
  const code = arrange.post(rt, t.id, { kind: 'block', valid: true, block: { id: 'code', type: 'code', version: 1, code: 'x', fallback: 'x' }, files: [file] });
  // A record whose name would break the header, as no call can make (FILE_NAME refuses it).
  const quoted = arrange.post(rt, t.id, { kind: 'block', valid: true, block: block('quoted'), files: [{ ...file, name: 'a"b.png' }] });
  await rt.store.flush();
  return { t, it, other, message, code, quoted, bytes, sha256 };
}

const url = (t, it, name, sha) => `/api/threads/${t.id}/items/${it.id}/files/${name}?sha=${sha}`;

test('#780 a review’s image is served by its name and SHA-256, with the exact headers, CORP included', async () => {
  const { t, it, bytes, sha256 } = await reviewWithImage();
  const r = await get(url(t, it, 'today.png', sha256));
  assert.equal(r.status, 200);
  assert.deepEqual(r.bytes, bytes);
  assert.deepEqual(Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k.toLowerCase(), v])), {
    'content-type': 'image/png',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'",
    'content-disposition': 'inline; filename="today.png"',
    'cache-control': 'private, max-age=31536000, immutable',
    'cross-origin-resource-policy': 'same-origin',
  });
});

test('#780 anything but the item’s own file is the same 404: another name, item, thread or SHA-256', async () => {
  const { t, it, other, message, code, sha256 } = await reviewWithImage();
  const misses = [
    url(t, code, 'today.png', sha256),
    url(t, message, 'today.png', sha256),
    url(t, it, 'nope.png', sha256),
    url(t, other, 'today.png', sha256),
    url(t, it, 'today.png', 'f'.repeat(64)),
    url(t, { id: 'it_missing' }, 'today.png', sha256),
    url({ id: 'th_missing' }, it, 'today.png', sha256),
    `/api/threads/${t.id}/items/${it.id}/files/today.png`,
  ];
  const bodies = new Set();
  for (const path of misses) {
    const r = await get(path);
    assert.equal(r.status, 404, path);
    bodies.add(r.text);
  }
  assert.equal(bodies.size, 1, 'every miss says the same thing');
});

test('#780 the header’s filename is kept whole even if a record’s name held a quote', async () => {
  const { t, quoted, sha256 } = await reviewWithImage();
  const r = await get(url(t, quoted, encodeURIComponent('a"b.png'), sha256));
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-disposition'], 'inline; filename="a_b.png"');
});

test('#825 an item whose blob is gone from the store is the same 404, not a 500 naming its path', async () => {
  const { rt } = app;
  const { t, it, sha256 } = await reviewWithImage();
  const gone = await rt.blobs.put(png(9, 7));
  const file = { name: 'gone.png', ref: null, sha256: gone.sha256, size: gone.size, type: 'image/png', width: 9, height: 7 };
  const block = { id: 'gone', type: 'review', version: 1, format: 'markdown', content: 'x', fallback: 'x' };
  const item = arrange.post(rt, t.id, { kind: 'block', valid: true, block, files: [file] });
  await rt.store.flush();
  await rm(rt.blobs.pathOf(gone.sha256));
  const r = await get(url(t, item, 'gone.png', gone.sha256));
  const miss = await get(url(t, it, 'nope.png', sha256));
  assert.equal(r.status, 404);
  assert.equal(r.text, miss.text, 'the same words as any other miss');
  assert.doesNotMatch(r.text, /blobs|ENOENT/);
});

/** A review with one 5 MiB copy, as a call makes it, and what a request for it answers. */
async function reviewWithCopy() {
  const { rt } = app;
  const { t } = await reviewWithImage();
  const [se] = arrange.sessionsIn(rt, t.id);
  const bytes = png(4, 3, 5 * 1024 * 1024);
  await writeFile(join(dir, 'clip.png'), bytes);
  rt.store.emit('project', { ...rt.store.state.projects.p1, folder: dir });
  const block = { id: 'copied', type: 'review', version: 1, format: 'markdown', content: 'x', fallback: 'x', files: [{ path: join(dir, 'clip.png') }] };
  const { args, ...given } = await arrange.blockFiles(rt, se.id, 'show_block', { block });
  assert.equal(rt.toolsFor(se.id).show_block(args, given).ok, true);
  await rt.store.flush();
  const it = rt.store.items(t.id).find((i) => i.block?.id === 'copied');
  const [file] = it.files;
  const at = (over = {}) => {
    const { thread, item, name, copy } = { thread: t.id, item: it.id, name: file.name, copy: file.copy, ...over };
    return `/api/threads/${thread}/items/${item}/files/${name}?copy=${copy}`;
  };
  const ask = (headers = {}, over = {}) => fakeRequest(app.handle, { host: `127.0.0.1:${PORT}`, path: at(over), headers });
  return { t, it, file, bytes, ask, path: join(dir, 'reviews', t.id, `${it.id}.files`, file.copy) };
}

test('#2219 a copy is sent whole with no range, and at most 2 MiB of it to one, saying which bytes', async () => {
  const { file, bytes, ask } = await reviewWithCopy();
  const whole = await ask();
  assert.equal(whole.status, 200);
  assert.deepEqual(whole.bytes, bytes);
  assert.deepEqual(Object.fromEntries(Object.entries(whole.headers).map(([k, v]) => [k.toLowerCase(), v])), {
    'content-type': 'image/png',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'",
    'content-disposition': 'inline; filename="clip.png"',
    'cache-control': 'private, max-age=31536000, immutable',
    'cross-origin-resource-policy': 'same-origin',
    'accept-ranges': 'bytes',
    etag: `"${file.copy}"`,
    'content-length': String(bytes.length),
  });
  const MOST = 2 * 1024 * 1024;
  for (const [range, from, to] of [
    ['bytes=0-', 0, MOST - 1],
    ['bytes=100-199', 100, 199],
    ['bytes=-100', bytes.length - 100, bytes.length - 1],
  ]) {
    const r = await ask({ range });
    assert.equal(r.status, 206, range);
    assert.equal(r.headers['content-range'], `bytes ${from}-${to}/${bytes.length}`);
    assert.equal(r.headers['content-length'], String(to - from + 1));
    assert.deepEqual(r.bytes, bytes.subarray(from, to + 1));
  }
});

test('#2219 an SVG’s address downloads it, whole or a range, kept from script and from other sites; any other picture’s shows it', async () => {
  const { rt } = app;
  const { t } = await reviewWithImage();
  const [se] = arrange.sessionsIn(rt, t.id);
  rt.store.emit('project', { ...rt.store.state.projects.p1, folder: dir });
  await writeFile(join(dir, 'a.svg'), '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script>x()</script></svg>');
  await writeFile(join(dir, 'a.avif'), await readFile(new URL('fixtures/avif/still.avif', import.meta.url)));
  const files = [{ path: join(dir, 'a.svg') }, { path: join(dir, 'a.avif') }];
  const block = { id: 'drawn', type: 'review', version: 1, format: 'markdown', content: 'x', fallback: 'x', files };
  const { args, ...given } = await arrange.blockFiles(rt, se.id, 'show_block', { block });
  assert.equal(rt.toolsFor(se.id).show_block(args, given).ok, true);
  await rt.store.flush();
  const it = rt.store.items(t.id).find((i) => i.block?.id === 'drawn');
  const ask = ({ name, copy }, headers) =>
    fakeRequest(app.handle, { host: `127.0.0.1:${PORT}`, path: `/api/threads/${t.id}/items/${it.id}/files/${name}?copy=${copy}`, headers });
  for (const [file, type, how] of [
    [it.files[0], 'image/svg+xml', 'attachment'],
    [it.files[1], 'image/avif', 'inline'],
  ])
    for (const headers of [{}, { range: 'bytes=0-9' }]) {
      const r = await ask(file, headers);
      assert.equal(r.status, headers.range ? 206 : 200);
      assert.equal(r.headers['content-type'], type);
      assert.equal(r.headers['content-disposition'], `${how}; filename="${file.name}"`);
      assert.equal(r.headers['content-security-policy'], "sandbox; default-src 'none'");
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
      assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin');
    }
});

test('#2219 the page plays a video from Postbox’s own address alone, and an agent reads what a review takes, here and on a host', async () => {
  const policy = String((await get('/')).headers['content-security-policy']);
  assert.match(policy, /default-src 'self';/);
  assert.doesNotMatch(policy, /media-src/, 'nothing widens it for media, here or hosted: one header serves both');
  const show = TOOL_DEFS.find((d) => d.name === 'show_block')?.description ?? '';
  assert.match(
    show,
    /PNG, JPEG, GIF, WebP, AVIF, SVG, MP4, MOV, WebM or MKV, up to 100 MB each; from a remote host, pictures only, 5 MB each and about 12 MB together/,
  );
});

test('#2219 a range past the end is a 416 with the file’s size; two, nonsense, or one of another file get the whole file', async () => {
  const { bytes, ask } = await reviewWithCopy();
  const past = await ask({ range: `bytes=${bytes.length}-` });
  assert.deepEqual([past.status, past.headers['content-range'], past.bytes.length], [416, `bytes */${bytes.length}`, 0]);
  for (const headers of [{ range: 'bytes=0-1,5-6' }, { range: 'nonsense' }, { range: 'bytes=0-9', 'if-range': '"another"' }]) {
    const r = await ask(headers);
    assert.deepEqual([r.status, r.bytes.length], [200, bytes.length], JSON.stringify(headers));
  }
});

test('#2219 every miss is the same 404, with and without a range: the thread, item, name or copy, or a copy gone or cut short', async () => {
  const { path, ask } = await reviewWithCopy();
  const said = new Set();
  const misses = async (over) => {
    for (const headers of [{}, { range: 'bytes=0-' }, { range: 'bytes=999999999-' }]) {
      const r = await ask(headers, over);
      said.add(JSON.stringify([r.status, r.text, r.headers]));
    }
  };
  for (const over of [
    { thread: 'th_missing' },
    { item: 'it_missing' },
    { name: 'other.png' },
    { copy: 'f'.repeat(32) },
    { copy: '' },
    { copy: '..%2F..%2Fsnapshot.json' },
  ])
    await misses(over);
  await truncate(path, 100);
  await misses();
  await rm(path);
  await misses();
  assert.equal(said.size, 1, [...said].join('\n'));
  assert.equal(JSON.parse([...said][0])[0], 404);
});

test('#2213 an older revision of a review is served as text, and every other number, item or thread is the same 404', async () => {
  const { rt } = app;
  const { t, other } = await reviewWithImage();
  const se = arrange.sessionsIn(rt, t.id)[0];
  const block = { id: 'older', type: 'review', version: 1, format: 'markdown', content: '# <b>One</b>', fallback: 'x' };
  assert.equal(rt.toolsFor(se.id).show_block({ block }).ok, true);
  assert.equal((await rt.toolsFor(se.id).update_block({ block: { ...block, content: 'Two' } })).ok, true);
  await rt.store.flush();
  const it = rt.store.items(t.id).find((i) => i.block?.id === 'older');
  const at = (thread, item, n) => `/api/threads/${thread}/items/${item}/revisions/${n}`;
  const r = await get(at(t.id, it.id, 1));
  assert.deepEqual([r.status, r.bytes.toString()], [200, '# <b>One</b>']);
  assert.equal(r.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin');
  const said = new Set();
  for (const path of [at(t.id, it.id, 2), at(t.id, other.id, 1), at('th_missing', it.id, 1), at(t.id, 'it_missing', 1), at(t.id, '..%2F..%2Fstore', 1)]) {
    const miss = await get(path);
    assert.equal(miss.status, 404, path);
    said.add(miss.text);
  }
  assert.equal(said.size, 1, 'every miss says the same thing');
});
