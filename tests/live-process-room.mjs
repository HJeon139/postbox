// #1975, slice 2: a room with @coder on Claude Code whose processes play recordings with stdin held open, and a fake
// kill, for the runtime tests of a process that outlives its turn (live-process-runtime, live-process-rows).

import assert from 'node:assert/strict';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { fixture, lineSpawn } from './claude-stdin-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';
import { UNTIL_MS } from './until-turns.mjs';

export const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** Waits for `ok`, up to UNTIL_MS of real time. @param {() => boolean} ok @param {string} what */
export async function until(ok, what) {
  // Ended by real time, not a count of polls: 400 of 5 ms ran out at 2.13 s on a loaded CI runner while a recorded turn
  // still played (#1975’s “never took” test). The test’s own timeout is longer still.
  const end = performance.now() + UNTIL_MS;
  while (!ok() && performance.now() < end) await sleep(5);
  assert.ok(ok(), what);
}

/**
 * A runtime on `store` with Claude Code, whose processes play these recordings in turn, each holding its stdin open.
 * @param {any} store @param {(string | any[])[]} names  recordings by name, or a stream of events @param {{ pauseAfter?: number, resume?: Promise<unknown> }} [firstPause]
 */
export function runtimeOn(store, names, firstPause = {}) {
  const spawned = /** @type {any[]} */ ([]);
  const children = /** @type {any[]} */ ([]);
  const spawnImpl = (/** @type {string} */ bin, /** @type {string[]} */ args, /** @type {any} */ o) => {
    const name = names[Math.min(spawned.length, names.length - 1)];
    const played = lineSpawn(Array.isArray(name) ? name : fixture(name), spawned.length ? {} : firstPause);
    spawned.push(played.run);
    const child = played.spawnImpl(bin, args, o);
    child.pid = 424_200 + children.length; // made up, and never signalled for real (kill below)
    child.spawnOpts = o; // what it started with, its environment included (live-admission-quiet)
    children.push(child);
    return child;
  };
  // Never a real signal: the stand-in CLI’s pid is made up. A signal to its group ends it, as it would the CLI.
  const killed = /** @type {any[]} */ ([]);
  const kill = (/** @type {number} */ pid, /** @type {string | number} */ sig) => {
    const child = children.find((c) => c.pid === Math.abs(pid));
    // Signal 0 asks whether the group is still there, as stopTurn does until it’s gone.
    if (sig === 0) {
      if (!child || child.ended) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
      return true;
    }
    killed.push([pid, sig]);
    if (child && !child.ended) {
      child.ended = true;
      setImmediate(() => {
        child.emit('exit', null, sig);
        child.emit('close', null, sig);
      });
    }
    return true;
  };
  // What ps lists: one process that isn’t the CLI’s, since an empty list reads as one ps couldn’t give (#1606), and those
  // a test adds to stop (live-job-stop).
  const procs = /** @type {any[]} */ ([{ pid: 1, ppid: 0, pgid: 1, command: 'launchd' }]);
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-live-rt-'), spawnImpl, kill, listProcesses: async () => procs });
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  return { rt, spawned, killed, children, procs };
}

/**
 * A room with @coder on Claude Code, whose processes play these recordings in turn, each holding its stdin open.
 * @param {(string | any[])[]} names @param {{ pauseAfter?: number, resume?: Promise<unknown> }} [firstPause]
 * @param {{ store?: any }} [o]  a store of the test’s own, such as one on disk to load again
 */
export function room(names, firstPause = {}, { store = new Store(null) } = {}) {
  const { rt, spawned, killed, children, procs } = runtimeOn(store, names, firstPause);
  store.emit('project', { id: 'p1', name: 'P', folder: tempDir('pb-live-project-') });
  const persona = rt.createPersona({ handle: 'coder', backend: 'claude-code' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [persona.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  return { rt, store, t, se, persona, spawned, killed, children, procs };
}
