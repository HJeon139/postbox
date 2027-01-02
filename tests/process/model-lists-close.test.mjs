// Closing the lists of models waits for a listing under way to end (#2980, server/model-lists.mjs): Postbox exits soon
// after, and a CLI that ignores SIGTERM would outlive it. Real processes, each of which never answers.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ModelLists } from '../../server/model-lists.mjs';
import { agyModels, claudeModels, codexModels, kiroModels } from '../../server/remote/host/harness-models.mjs';
import { tempDir } from '../temp-dirs.mjs';

/** @type {number[]} */
const pids = [];
const alive = (/** @type {number} */ pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
after(() => {
  for (const pid of pids.filter(alive)) process.kill(pid, 'SIGKILL');
});

for (const [name, models] of Object.entries({ agyModels, claudeModels, codexModels, kiroModels }))
  test(`a CLI that ignores SIGTERM has gone once the lists have closed: ${name}`, async () => {
    const dir = tempDir('pb-lists-close-');
    const bin = join(dir, 'cli');
    const pidFile = join(dir, 'pid');
    writeFileSync(
      bin,
      `#!${process.execPath}\nprocess.on('SIGTERM', () => {});\nrequire('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetTimeout(() => {}, 30_000);\n`,
    );
    chmodSync(bin, 0o755);
    const adapter = { capabilities: {}, listModels: (/** @type {any} */ _listed, /** @type {AbortSignal} */ signal) => models(bin, { signal }) };
    const lists = new ModelLists(/** @type {any} */ ({ names: () => ['cli'], get: () => adapter, runsHere: () => true }), {
      file: join(dir, 'model-lists.json'),
    });
    void lists.list('cli');
    while (!existsSync(pidFile) || !readFileSync(pidFile, 'utf8')) await new Promise((r) => setTimeout(r, 20));
    const pid = Number(readFileSync(pidFile, 'utf8'));
    pids.push(pid);
    await lists.close();
    // Sent SIGKILL by then, which the system may take a moment to act on.
    for (let i = 0; i < 10 && alive(pid); i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(alive(pid), false);
  });
