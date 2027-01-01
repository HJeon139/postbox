// This computer’s git, read for real through runGit (server/remote/here-git.mjs, #2689): its version alone, which each
// host’s card shows when it’s under 2.48. With git run, so it’s a process test.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hereGitVersion } from '../../server/remote/here-git.mjs';

test('#2689 this computer’s git is read for real, as its version alone', async () => {
  const { version } = await hereGitVersion();
  assert.match(version ?? '', /^\d+\.\d+(\.\d+)?$/, 'the git this test runs on answers, and only its number is kept');
});
