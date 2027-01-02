// What Postbox asks GitHub, and how much of an answer it takes (server/update/download.mjs;
// designs/architecture/live-update.md, “Looking for a release”). A local server stands in for GitHub.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { download } from '../../server/update/download.mjs';
import { RELEASES } from '../../server/update/release-source.mjs';

/** @type {import('node:http').IncomingMessage[]} */
const asked = [];
/** What each path answers. @type {Map<string, (res: import('node:http').ServerResponse) => void>} */
const answers = new Map(
  Object.entries({
    '/file': (res) => res.end('the bytes'),
    '/zipped': (res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(100_000))),
    '/gone': (res) => res.writeHead(404).end('no'),
    '/long': (res) => res.end(Buffer.alloc(1001)),
    '/endless': (res) => {
      const more = () => {
        if (res.destroyed) return;
        res.write(Buffer.alloc(65_536));
        setImmediate(more);
      };
      more();
    },
    '/slow': (res) => res.write('a'),
    '/away': (res) => res.writeHead(302, { location: 'http://localhost:1/file' }).end(),
    '/file-url': (res) => res.writeHead(302, { location: 'file:///etc/hosts' }).end(),
    '/nowhere': (res) => res.writeHead(302).end(),
  }),
);
for (const n of [1, 2, 3, 4]) answers.set(`/hop${n}`, (res) => res.writeHead(302, { location: n === 1 ? '/file' : `/hop${n - 1}` }).end());
const server = createServer((req, res) => {
  asked.push(req);
  const answer = answers.get(req.url ?? '');
  if (typeof answer === 'function') answer(res);
  else res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
after(() => {
  server.closeAllConnections();
  server.close();
});
const host = `127.0.0.1:${/** @type {any} */ (server.address()).port}`;
const get = (/** @type {string} */ path, o = {}) =>
  download(`http://${host}${path}`, { from: { protocol: 'http:', hosts: [host] }, limit: 1000, timeoutMs: 5000, ...o });

test('it asks with its name alone, and gives the bytes', async () => {
  assert.equal(String(await get('/file')), 'the bytes');
  const { method, headers } = asked.at(-1) ?? assert.fail();
  assert.equal(method, 'GET');
  assert.equal(headers['user-agent'], 'postbox');
  for (const h of ['cookie', 'authorization', 'referer', 'origin']) assert.equal(headers[h], undefined, h);
});

test('it follows three redirects, and no fourth', async () => {
  assert.equal(String(await get('/hop3')), 'the bytes');
  await assert.rejects(get('/hop4'));
});

test('a redirect to another host, another kind of address or nowhere isn’t followed', async () => {
  await assert.rejects(get('/away'), /another address/);
  await assert.rejects(get('/file-url'), /another address/);
  await assert.rejects(get('/nowhere'));
});

test('it stops at the limit, zipped answers too, and when the time is up', async () => {
  await assert.rejects(get('/long'), /larger/);
  await assert.rejects(get('/endless'), /larger/);
  await assert.rejects(get('/zipped'), /larger/);
  await assert.rejects(get('/slow', { timeoutMs: 100 }));
});

test('a file that isn’t there says so, so a release taken back can be told from no network', async () => {
  await assert.rejects(get('/gone'), { status: 404 });
});

test('a cancel ends it', async () => {
  const stop = new AbortController();
  const going = get('/slow', { signal: stop.signal });
  stop.abort();
  await assert.rejects(going);
});

test('the real addresses are GitHub’s, over HTTPS alone', async () => {
  assert.deepEqual(RELEASES.hosts, ['github.com', 'release-assets.githubusercontent.com']);
  assert.equal(RELEASES.protocol, 'https:');
  assert.equal(RELEASES.statement, 'https://github.com/HJeon139/postbox/releases/latest/download/postbox.sigstore.json');
  const release = { version: '5.93.0', format: 5, file: 'postbox-5.93.0-format5.tgz', sha256: '' };
  assert.equal(RELEASES.packageOf(release), 'https://github.com/HJeon139/postbox/releases/download/v5.93.0/postbox-5.93.0-format5.tgz');
  await assert.rejects(download(`http://${host}/file`, { from: RELEASES, limit: 10, timeoutMs: 1000 }), /another address/);
});
