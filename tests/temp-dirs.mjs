// This module is a per-process temp-dir helper (#797, #921): it creates temp folders and removes them synchronously on
// `process.on('exit')` (after all `after` hooks and even after top-level throws), making read-only subdirectories
// writable first without following symlinks. A process killed by a signal skips `exit`, so its folders are left to the
// gate’s sweep (tools/gate-tmp.mjs, #797) and its leftovers check (tools/check.mjs, #922).

import * as fs from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeAll } from '../tools/gate-tmp.mjs';
import { allowHelperPrefix } from './guard-tmp.mjs';

const made = [];

/** Removes every folder tempDir has made so far; the exit handler calls it when the test file’s process ends. */
export function removeTempDirs() {
  for (const dir of made.splice(0)) removeAll(fs, dir);
}
// Synchronous, as an exit handler must be: removeAll uses only the fs’s Sync calls.
process.on('exit', removeTempDirs);

/**
 * Makes a temp folder named from `prefix`, removed when the test file’s process exits.
 * @param {string} prefix
 * @param {string} [root] the folder to make it in, the system temp folder by default
 */
export function tempDir(prefix, root = tmpdir()) {
  allowHelperPrefix(join(root, prefix));
  const dir = mkdtempSync(join(root, prefix));
  made.push(dir);
  return dir;
}
