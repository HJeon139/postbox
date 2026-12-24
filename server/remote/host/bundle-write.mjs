// A git bundle written to a file and hashed in one pass, as git makes it (#2592; designs/architecture/child-sessions.md,
// “On another computer”, the first security rule): `git bundle create -` writes to its output, which goes to the file and
// to the hash together, so the bundle is never read again to hash it. It runs where the bundle is made: here, or in a
// host’s daemon.

import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';

/** @typedef {{ size: number, sha256: string }} Sum */

/**
 * An exec for runGit (git-run.mjs) whose `bundle create -` writes to `out`, mode 0600, and counts and hashes what it
 * writes into `sum`; every other git command it runs as execFile does. @param {string} out @param {Partial<Sum>} sum
 * @returns {typeof execFile}
 */
export function bundleWriter(out, sum) {
  return /** @type {any} */ (
    (/** @type {string} */ file, /** @type {string[]} */ args, /** @type {any} */ opts, /** @type {any} */ done) => {
      if (!(args.includes('bundle') && args.includes('create') && args.includes('-'))) return execFile(file, args, opts, done);
      const child = spawn(file, args, { cwd: opts.cwd, env: opts.env, timeout: opts.timeout, stdio: ['ignore', 'pipe', 'pipe'] });
      const hash = createHash('sha256');
      const to = createWriteStream(out, { mode: 0o600 });
      let size = 0;
      let stderr = '';
      child.stderr.on('data', (/** @type {Buffer} */ b) => (stderr += b));
      child.stdout.on('data', (/** @type {Buffer} */ b) => {
        hash.update(b);
        size += b.length;
      });
      child.stdout.pipe(to);
      Promise.all([once(child, 'close'), once(to, 'finish')]).then(
        ([[code]]) => {
          Object.assign(sum, { size, sha256: hash.digest('hex') });
          done(code === 0 ? null : Object.assign(new Error(stderr), { code: code ?? 1 }), '', stderr);
        },
        (e) => done(Object.assign(e, { code: 1 }), '', `${stderr}${e.message}`),
      );
      return child;
    }
  );
}
