// Ask a host program for its version, with the same PATH a harness runs on.

import { versionIn } from '../../../shared/cli-version.mjs';

/** How long `--version` may take. A CLI’s first run can unpack itself, so it’s generous. */
export const VERSION_TIMEOUT_MS = 10_000;

/** @param {import('./programs.mjs').ExecFile} execFile @param {NodeJS.ProcessEnv} runEnv @param {string} path */
export const programVersion = (execFile, runEnv, path) =>
  new Promise((resolve) => {
    try {
      execFile(path, ['--version'], { timeout: VERSION_TIMEOUT_MS, maxBuffer: 64 * 1024, env: runEnv }, (err, stdout) =>
        resolve(err ? { error: err.message } : { version: versionIn(String(stdout)) }),
      );
    } catch (e) {
      resolve({ error: e.message });
    }
  });
