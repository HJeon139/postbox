// A second Ctrl-C while Postbox closes joins the first close (#1614; designs/architecture/background-processes.md,
// “Shutdown and restart”): a second close would find no kept job, and exit before the first had ended them.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../temp-dirs.mjs';

const BIN = fileURLToPath(new URL('../../bin/postbox.mjs', import.meta.url));

/** main() with a stand-in start whose close takes PB_CLOSE_MS, each close’s start and end on stdout. */
const SCRIPT = `
import { main } from ${JSON.stringify(BIN)};
let n = 0;
const start = async () => ({
  close: async () => {
    const i = ++n;
    console.log('close ' + i + ' start');
    await new Promise((r) => setTimeout(r, Number(process.env.PB_CLOSE_MS)));
    console.log('close ' + i + ' end');
  },
});
await main(['--port', '4999', '--data', process.env.PB_DATA], start);
console.log('ready');
setInterval(() => {}, 1000); // held open, as a listening server holds Postbox
`;

/**
 * Runs it, sends `first`, then `second` after `gapMs`, and gives its exit code and its lines after “ready”.
 * @param {{ closeMs: number, gapMs: number, first: NodeJS.Signals, second: NodeJS.Signals }} o
 */
async function signaledTwice({ closeMs, gapMs, first, second }) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', SCRIPT], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PB_DATA: join(tempDir('pb-close-once-'), 'data'), PB_CLOSE_MS: String(closeMs) },
    timeout: 20_000,
    killSignal: 'SIGKILL', // it handles SIGTERM
  });
  let out = '';
  const closed = new Promise((r) => child.once('close', r));
  const ready = new Promise((r) => {
    const read = (/** @type {Buffer} */ d) => {
      out += d;
      if (out.includes('ready')) r(null);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
  });
  try {
    await Promise.race([ready, closed]);
    assert.equal(child.exitCode, null, `it exited before it was ready:\n${out}`);
    child.kill(first);
    await new Promise((r) => setTimeout(r, gapMs));
    child.kill(second);
    const code = await closed;
    return { code, lines: out.split('ready\n')[1].trim().split('\n') };
  } finally {
    child.kill('SIGKILL');
  }
}

test('two signals close Postbox once, and it exits only when that close has finished', async () => {
  const r = await signaledTwice({ closeMs: 600, gapMs: 60, first: 'SIGINT', second: 'SIGINT' });
  assert.deepEqual(r, { code: 0, lines: ['close 1 start', 'close 1 end'] });
});

test('a signal a second or more after the first joins the close too, and says what it waits for', async () => {
  const r = await signaledTwice({ closeMs: 1800, gapMs: 1200, first: 'SIGINT', second: 'SIGTERM' });
  assert.equal(r.code, 0);
  assert.deepEqual([r.lines[0], r.lines[2], r.lines.length], ['close 1 start', 'close 1 end', 3]);
  assert.match(r.lines[1], /^Postbox is still closing\. .*background jobs to stop.*such as an upload/);
});
