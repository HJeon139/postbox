// Kiro’s memory setting when its home can’t be written (#732): real fs, a home that’s read-only. The turn’s refusal
// names the settings file on purpose, as an agent’s folder is named (adapters/folder.mjs), with the error’s code, never
// Node’s own message.

import assert from 'node:assert/strict';
import { chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { kiroMemoryOff } from '../server/remote/host/kiro-memory.mjs';
import { tempDir } from './temp-dirs.mjs';

const asRoot = process.getuid?.() === 0; // root writes in a read-only folder

test('#732: Kiro’s memory setting that can’t be written is refused by its code, not Node’s message', { skip: asRoot }, async () => {
  const home = tempDir('pb-kiro-memory-words-');
  await chmod(home, 0o500);
  try {
    await assert.rejects(kiroMemoryOff(home), (e) => {
      assert.equal(
        e.message,
        `Postbox couldn’t turn Kiro’s memory off in ${join(home, 'settings', 'cli.json')} (EACCES), so the turn didn’t start. Check that the folder is yours and writable.`,
      );
      assert.equal(e.cause, undefined, 'no cause holding Node’s text');
      return true;
    });
  } finally {
    await chmod(home, 0o700);
  }
});
