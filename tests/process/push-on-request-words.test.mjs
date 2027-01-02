// Postbox’s own push when it can’t set up its empty repository (#732): a real mkdtemp under a temp folder that isn’t
// there. What the agent reads says so by the error’s code, never Node’s message, which names the folder’s place on this
// computer. The remote is a local path, so nothing here reaches a network.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { runPush } from '../../server/push-on-request.mjs';
import { tempDir } from '../temp-dirs.mjs';

test('#732: a push whose own repository can’t be made says so by the code, not the temp folder’s place', async () => {
  const gone = join(tempDir('pb-push-words-'), 'not-there');
  const was = process.env.TMPDIR;
  process.env.TMPDIR = gone; // os.tmpdir() reads it at each call
  let done;
  try {
    done = await runPush({ url: join(gone, 'remote.git'), branch: 'main', sha: 'a'.repeat(40), objects: join(gone, 'objects') });
  } finally {
    process.env.TMPDIR = was;
  }
  assert.equal(done.ok, false);
  assert.ok(!done.error.includes(gone), `no path of this computer: ${done.error}`);
  assert.equal(done.error, 'Postbox couldn’t set up its push: ENOENT');
});
