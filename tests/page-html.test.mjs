// The page’s HTML names the build that served it (server/page-html.mjs; designs/architecture/page-version.md), so a page
// open through an update can tell its own code from the server’s.

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { stamped } from '../server/page-html.mjs';
import { file, servedFile } from '../server/served-files.mjs';
import { tempDir } from './temp-dirs.mjs';

/** What file() sends. @param {string} path @param {{ version: string, commit: string | null }} [build] */
async function sent(path, build) {
  const r = { headers: /** @type {any} */ ({}), body: '' };
  const res = { writeHead: (_status, headers) => (r.headers = headers), end: (body) => (r.body = String(body)) };
  await file(/** @type {any} */ (res), path, {}, null, build && stamped(build));
  return r;
}

test('the page’s own HTML takes the stamp', async () => {
  const html = await readFile(new URL('../app/index.html', import.meta.url));
  assert.match(String(stamped({ version: '5.27.0', commit: 'abc1234' }).of(html)), /<html lang="en" data-build="5\.27\.0 abc1234">/);
  assert.match(String(stamped({ version: '5.27.0', commit: null }).of(html)), /<html lang="en" data-build="5\.27\.0">/);
});

test('each build’s HTML has its own ETag, so a cached page is fetched again after an update, and the file itself stays as it is', async () => {
  const dir = tempDir('pb-page-html-');
  await writeFile(join(dir, 'index.html'), '<html lang="en">The page</html>');
  const path = await servedFile(dir, 'index.html');
  const one = await sent(path, { version: '1.0.0', commit: null });
  const two = await sent(path, { version: '2.0.0', commit: null });
  assert.equal(one.body, '<html lang="en" data-build="1.0.0">The page</html>');
  assert.equal(two.body, '<html lang="en" data-build="2.0.0">The page</html>');
  assert.notEqual(one.headers.etag, two.headers.etag);
  assert.equal((await sent(path, { version: '1.0.0', commit: null })).headers.etag, one.headers.etag);
  assert.equal((await sent(path)).body, '<html lang="en">The page</html>');
});
