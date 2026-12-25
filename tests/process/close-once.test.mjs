// A second Ctrl-C while Postbox closes waits for the first close (#1614): a close waits for the kept jobs it stopped to
// go (kept-jobs.mjs), and a second close would find nothing kept, finish and exit first, leaving a job running and its
// agent untold. `npm start` sends one Ctrl-C as two SIGINTs about 10 ms apart.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../temp-dirs.mjs';

const BIN = fileURLToPath(new URL('../../bin/postbox.mjs', import.meta.url));

/** main() with a stand-in start whose close takes 600 ms, each close's start and end on stdout. */
const SCRIPT = `
import { main } from ${JSON.stringify(BIN)};
let n = 0;
const start = async () => ({
  close: async () => {
    const i = ++n;
    console.log('close ' + i + ' start');
    await new Promise((r) => setTimeout(r, 600));
    console.log('close ' + i + ' end');
  },
});
await main(['--port', '4999', '--data', process.env.PB_DATA], start);
console.log('ready');
setInterval(() => {}, 1000); // held open, as the server's listening socket holds Postbox
`;

test('two SIGINTs close Postbox once, and it exits only when that close has finished', async () => {
  const data = join(tempDir('pb-close-once-'), 'data');
  const child = spawn(process.execPath, ['--input-type=module', '-e', SCRIPT], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PB_DATA: data },
  });
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
  });
  child.stderr.on('data', (d) => {
    out += d;
  });
  await new Promise((r, no) => {
    const tick = setInterval(() => {
      if (!out.includes('ready')) return;
      clearInterval(tick);
      r(null);
    }, 10);
    child.on('exit', () => no(new Error(`it exited before it was ready:\n${out}`)));
  });
  child.kill('SIGINT');
  await new Promise((r) => setTimeout(r, 60));
  child.kill('SIGINT');
  const code = await new Promise((r) => child.on('exit', r));
  assert.equal(code, 0, out);
  assert.deepEqual(
    out.split('\n').filter((l) => l.startsWith('close')),
    ['close 1 start', 'close 1 end'],
    'one close, run to its end before the exit',
  );
});
