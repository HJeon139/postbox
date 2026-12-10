// What the held-stdin tests share (#1975): Claude Code’s recorded streams, a turn context, and a spawn that plays a
// stream as the CLI would. Moved from tests/claude-stdin.test.mjs.

import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { tempDir } from './temp-dirs.mjs';

// Streams recorded from real Claude Code turns (tests/fixtures/claude-code/, claude 2.1.296), with local paths removed.
/** A recording from tests/fixtures/claude-code/, or, named with its folder, from tests/fixtures/. @param {string} name */
export const fixture = (name) =>
  readFileSync(new URL(`fixtures/${name.includes('/') ? name : `claude-code/${name}`}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l));

const tick = () => new Promise((r) => setImmediate(r));

/** A turn context with what these tests need. */
export function fakeCtx() {
  const abort = new AbortController();
  return {
    abort,
    signal: abort.signal,
    mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_1',
    persona: { handle: 'coder', model: 'claude-opus-5-5', permissionMode: 'ask', folder: tempDir('pb-stdin-coder-'), description: '', instructions: '' },
    project: null,
    handles: ['coder'],
    state: {},
    saveState: () => {},
    pathOf: () => null,
    text: () => {},
    activity: () => {},
    status: () => {},
    compaction: () => {},
    denied: () => {},
  };
}

/**
 * A spawn that plays a recorded stream one line at a time once anything arrives on stdin, as the CLI starts on its
 * first message, and exits only once its stream is played and its stdin is closed, as the CLI does. Keeps what stdin
 * got, and how many lines had been played when stdin closed. With pauseAfter, it stops after that many lines until
 * `resume` settles, as a CLI waiting on a job does.
 * @param {any[]} lines @param {{ pauseAfter?: number, resume?: Promise<unknown> }} [o]
 */
export function lineSpawn(lines, { pauseAfter = -1, resume = Promise.resolve() } = {}) {
  const run = { args: /** @type {string[]} */ ([]), stdin: '', closedAfter: -1, paused: false };
  const spawnImpl = (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    run.args = args;
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 1 });
    let played = 0;
    let started = false;
    let closed = false;
    const exitIfDone = () => {
      if (closed && played === lines.length) setImmediate(() => child.emit('close', 0));
    };
    const play = async () => {
      if (started) return;
      started = true;
      for (const l of lines) {
        child.stdout.write(`${JSON.stringify(l)}\n`);
        played++;
        await tick();
        await tick();
        if (played === pauseAfter) {
          run.paused = true;
          await resume; // the test holds the CLI here, as a job that hasn’t ended yet would
          run.paused = false;
        }
      }
      child.stdout.end();
      exitIfDone();
    };
    child.stdin.on('data', (d) => {
      run.stdin += d;
      void play();
    });
    child.stdin.on('finish', () => {
      closed = true;
      run.closedAfter = played;
      void play();
      exitIfDone();
    });
    return child;
  };
  return { spawnImpl, run };
}
