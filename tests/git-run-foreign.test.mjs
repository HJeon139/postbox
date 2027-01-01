// Git in a repository that holds what came from another computer (#2592; designs/architecture/child-sessions.md, “On
// another computer”, the third security rule): no housekeeping of git’s own goes off in the background, where it
// would run outside the repository’s queue.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGit } from '../server/remote/host/git-run.mjs';

/** The config git ran with, from its environment, by a stand-in for execFile. */
async function configOf(/** @type {boolean} */ foreign) {
  /** @type {Record<string, string>} */
  let env = {};
  const exec = /** @type {any} */ (
    (/** @type {string} */ _f, /** @type {string[]} */ _a, /** @type {any} */ o, /** @type {Function} */ cb) => {
      env = o.env;
      cb(null, '', '');
    }
  );
  await runGit('/tmp', ['commit', '-m', 'x'], { exec, foreign });
  const pairs = Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]);
  return { ...Object.fromEntries(pairs), env };
}

test('#2592 git in a repository from another computer starts no housekeeping of its own, in the background or not', async () => {
  const c = await configOf(true);
  assert.deepEqual([c['gc.auto'], c['maintenance.auto'], c['gc.autoDetach'], c['maintenance.autoDetach']], ['0', 'false', 'false', 'false']);
  assert.equal((await configOf(false))['gc.auto'], undefined, 'elsewhere, git does as the repository says');
});

test('#2592 git in a repository from another computer reads no system or global config, and reaches nothing but files', async () => {
  const { env } = await configOf(true);
  assert.deepEqual([env.GIT_CONFIG_GLOBAL, env.GIT_CONFIG_NOSYSTEM, env.GIT_ALLOW_PROTOCOL], ['/dev/null', '1', 'file']);
});
