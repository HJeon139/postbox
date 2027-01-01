// The heavy-suite lock (tools/heavy-lock.mjs) with real processes: a run stopped while it waits, and runs racing for one
// slot. They start Node processes, so they live here rather than in tests/heavy-lock.test.mjs (the unit tests can’t
// start processes, tests/guard.mjs). Each test waits on a slot folder of its own, never the one every run shares.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tool = fileURLToPath(new URL('../../tools/heavy-lock.mjs', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'pb-heavy-process-'));
after(() => rmSync(root, { recursive: true, force: true }));
/** A slot folder of its own. */
const slotDir = () => mkdtempSync(join(root, 'slots-'));

/** Starts a copy of the tool that waits on a private slot folder, and resolves once its waiter file is there. */
async function waitingTool(/** @type {string} */ dir) {
  const env = { ...process.env, POSTBOX_HEAVY_DIR: dir, POSTBOX_HEAVY_SLOTS: '1' };
  delete env.POSTBOX_HEAVY_HELD;
  const child = spawn(process.execPath, [tool, 'test', '--', process.execPath, '-e', ''], { env, stdio: 'ignore' });
  const mine = join(dir, `.${child.pid}.json`);
  for (let i = 0; !existsSync(mine); i++) {
    assert.ok(i < 500, 'the tool started waiting');
    await new Promise((ok) => setTimeout(ok, 10));
  }
  return { child, mine };
}

test('a run stopped while it waits takes its waiter file with it, and still ends by that signal', async () => {
  const dir = slotDir();
  writeFileSync(join(dir, 'slot-0.json'), JSON.stringify({ pid: process.pid, label: 'this test' }));
  for (const signal of /** @type {const} */ (['SIGTERM', 'SIGINT'])) {
    const { child, mine } = await waitingTool(dir);
    const ended = once(child, 'exit');
    child.kill(signal);
    assert.deepEqual(await ended, [null, signal]);
    assert.equal(existsSync(mine), false, `its file is gone after ${signal}`);
  }
});

test('one run at a time holds the slot, with real processes racing for it', { timeout: 60_000 }, async (t) => {
  const dir = slotDir();
  const log = join(dir, 'held.log');
  const script = `
    import { appendFileSync } from 'node:fs';
    import { acquire } from ${JSON.stringify(pathToFileURL(tool).href)};
    const release = await acquire({ label: 'race', dir: ${JSON.stringify(dir)}, slots: 1, every: 5, log: () => {} });
    appendFileSync(${JSON.stringify(log)}, 'in ' + process.pid + '\\n');
    await new Promise((ok) => setTimeout(ok, 15));
    appendFileSync(${JSON.stringify(log)}, 'out ' + process.pid + '\\n');
    release();`;
  const runs = Array.from({ length: 8 }, () => spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'inherit' }));
  t.after(() => {
    for (const c of runs) c.kill();
  });
  const codes = await Promise.all(runs.map((c) => once(c, 'exit')));
  assert.deepEqual(
    codes.map(([code]) => code),
    Array(8).fill(0),
  );
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(lines.length, 16);
  for (let i = 0; i < lines.length; i += 2) assert.equal(lines[i + 1], lines[i].replace('in', 'out'), `nobody else came in at line ${i + 2}`);
  assert.deepEqual(readdirSync(dir), ['held.log'], 'no slot or waiter file is left');
});
