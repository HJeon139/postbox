// A stream written whole or not at all (#870, #2219, server/file-draft.mjs). What a power cut would take is held by what’s
// synced, and when: a test can’t cut the power, so each notes the calls.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeDraft } from '../server/file-draft.mjs';
import { tempDir } from './temp-dirs.mjs';

async function* chunks() {
  yield Buffer.from('one ');
  yield Buffer.from('two');
}

test('#2219 a file is synced after its last byte and before it’s closed, so what’s renamed next is whole after a power cut', async () => {
  const path = join(tempDir('pb-draft-'), 'x');
  /** @type {string[]} */
  const calls = [];
  const noted = async (/** @type {Parameters<typeof open>} */ ...args) => {
    const fh = await open(...args);
    for (const name of /** @type {const} */ (['write', 'sync', 'close'])) {
      const real = /** @type {Function} */ (fh[name]).bind(fh);
      fh[name] = (/** @type {any[]} */ ...a) => {
        calls.push(name);
        return real(...a);
      };
    }
    return fh;
  };
  const { size } = await writeDraft(path, chunks(), { open: /** @type {any} */ (noted) });
  assert.equal(size, 7);
  assert.deepEqual(calls, ['write', 'write', 'sync', 'close']);
});

test('#2219 a write that’s refused leaves no file', async () => {
  const path = join(tempDir('pb-draft-'), 'x');
  const check = (/** @type {number} */ written) => {
    if (written) throw new Error('No room.');
  };
  await assert.rejects(writeDraft(path, chunks(), { check }), /No room/);
  assert.equal(existsSync(path), false);
});
