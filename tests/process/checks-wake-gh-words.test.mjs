// A checks wake’s read when gh itself can’t answer (#732): the real gh call, with PATH set to a folder that has no gh,
// or a gh that exits 1 and says nothing. What the agent reads says so in Postbox’s words, never Node’s text, which
// quotes the whole command line.

import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readPr } from '../../server/checks-wake-gh.mjs';
import { tempDir } from '../temp-dirs.mjs';

const PR = { repo: 'octo/repo', number: 12, since: 1 };

/** Runs fn with PATH set to one folder alone, put back after. @param {string} dir @param {() => Promise<any>} fn */
async function withPath(dir, fn) {
  const was = process.env.PATH;
  process.env.PATH = dir;
  try {
    return await fn();
  } finally {
    process.env.PATH = was;
  }
}

test('#732: a checks wake with no gh on the PATH says gh isn’t installed, not Node’s spawn error', { skip: process.platform === 'win32' }, async () => {
  const empty = tempDir('pb-gh-none-');
  const { unread } = await withPath(empty, () => readPr(PR));
  assert.equal(unread.length, 2, 'neither the checks nor the news were read');
  for (const u of unread) {
    assert.ok(!/spawn|ENOENT/.test(u.why), `not Node’s words: ${u.why}`);
    assert.equal(u.why, 'gh isn’t installed, or isn’t on the PATH Postbox started with. Install it, or start Postbox where it’s on the PATH.');
    assert.equal(u.own, true, 'Postbox’s words, not quoted as gh’s');
  }
});

test('#732: a gh that fails and says nothing is said by its exit code, not with its command line', { skip: process.platform === 'win32' }, async () => {
  const bin = tempDir('pb-gh-quiet-');
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n');
  chmodSync(join(bin, 'gh'), 0o755);
  const { unread } = await withPath(bin, () => readPr(PR));
  assert.equal(unread.length, 2, 'neither the checks nor the news were read');
  for (const u of unread) {
    assert.ok(!/Command failed|pr checks|api graphql/.test(u.why), `no command line: ${u.why}`);
    assert.equal(u.why, 'gh exited with code 1 and said nothing.');
  }
});
