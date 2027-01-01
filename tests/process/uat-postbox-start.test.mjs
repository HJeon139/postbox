// A Postbox that fails to start (#782; tools/uat/postbox.mjs, startPostbox): once it stops waiting for the server
// to answer, it stops that server before it rejects, so a caller that catches the error and goes on, as a bench
// measuring its next size does, leaves nothing running on the port. The server is a stand-in that writes its pid
// and never listens, so it starts a real process and is under tests/process/ (npm run test:process).

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { portFree, startPostbox } from '../../tools/uat/postbox.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { freeHighPort } from './free-port.mjs';
import { pidIn, pidWithin } from './pid-file.mjs';

test('#782 a Postbox that never answers is stopped before startPostbox rejects, and its port is free', { timeout: 60_000 }, async (t) => {
  const root = tempDir('pb-start-');
  const pidFile = join(root, 'pid');
  // A stand-in left running would hold this test’s process open and outlive it.
  t.after(() => {
    const pid = pidIn(pidFile); // never 0, which would signal this test’s own process group (#2012)
    if (pid) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  });
  mkdirSync(join(root, 'server'));
  writeFileSync(
    join(root, 'server', 'index.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetInterval(() => {}, 1000);\n`,
  );
  const port = await freeHighPort();
  const lines = [];
  await assert.rejects(startPostbox({ root, port, data: join(root, 'data'), env: {}, log: (l) => lines.push(l), tries: 4 }), /Postbox didn’t start/);
  const pid = await pidWithin(pidFile, 5_000);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `the server it started is still running:\n${lines.join('\n')}`);
  assert.equal(await portFree(port), true, 'its port is free');
});
