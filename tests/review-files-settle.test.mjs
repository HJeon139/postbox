// A call’s files that can’t be removed once the call has answered (#732): real fs, a staged copy in a folder that can’t
// be written. The tool’s own answer stands, and the server’s log says what wasn’t removed; before, the removal’s
// error took the answer’s place, in Node’s words.

import assert from 'node:assert/strict';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { unstage } from '../server/review-copies.mjs';
import { keptIfShown } from '../server/review-files.mjs';
import { tempDir } from './temp-dirs.mjs';

const asRoot = process.getuid?.() === 0; // root removes a file from a read-only folder

test('#732: a refused call whose staged copy can’t be removed keeps its own answer', { skip: asRoot }, async (t) => {
  const logged = [];
  t.mock.method(console, 'error', (...a) => logged.push(a.join(' ')));
  const folder = join(tempDir('pb-settle-'), 'staged');
  await mkdir(folder);
  const path = join(folder, 'copy-1');
  await writeFile(path, 'bytes');
  const staged = [{ copy: 'copy-1', path, placed: false, again: false }];
  await chmod(folder, 0o500);
  try {
    const app = { args: {}, files: [{ name: 'a.png', copy: 'copy-1' }], staged, settle: (/** @type {boolean} */ keep) => unstage(staged, keep) };
    const reply = await keptIfShown(app, async () => ({ ok: false, message: 'That block is answered already.' }));
    assert.deepEqual(reply, { ok: false, message: 'That block is answered already.' });
    assert.equal(logged.length, 1, 'the log says what wasn’t removed');
    assert.match(logged[0], /EACCES/);
  } finally {
    await chmod(folder, 0o700);
  }
});
