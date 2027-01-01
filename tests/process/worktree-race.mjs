// Shared git overlap detector for tests of server/remote/host/repo-queue.mjs (#2513, #2500): wraps real git so every
// command that adds or removes a worktree or changes a branch waits briefly for another such command to begin, and
// records any pair that ran at the same time.

import { execFile, execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { tempDir } from '../temp-dirs.mjs';

/** Runs git synchronously with a test author identity. @param {string} cwd @param {string[]} args */
export const run = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** How long a command waits for another to begin, at most: a queue never lets one, so it waits this out each time. */
const HOLD_MS = 250;

/** Whether `args` add or remove a worktree, or make or delete a branch. @param {string[]} args */
export const mutatesRepo = (args) =>
  (args.includes('worktree') && (args.includes('add') || args.includes('remove'))) || (args[0] === 'branch' && args.length > 2);

/**
 * Shared overlap detector across both `git(cwd, args, o)` and `exec(file, args, o, cb)` callers.
 * @param {string[]} overlaps
 */
export function tracker(overlaps) {
  /** @type {Set<string>} */
  const running = new Set();
  /** @type {Array<() => void>} */
  let waiting = [];
  const hold = async (/** @type {string[]} */ args, /** @type {() => Promise<any>} */ fn) => {
    if (!mutatesRepo(args)) return fn();
    const name = args
      .filter((a) => !a.startsWith('-') && a !== 'submodule.recurse=false')
      .slice(0, 2)
      .join(' ');
    for (const other of running) overlaps.push(`${name} began while ${other} ran`);
    running.add(name);
    for (const wake of waiting) wake();
    waiting = [];
    await new Promise((done) => {
      waiting.push(done);
      setTimeout(done, HOLD_MS);
    });
    try {
      return await fn();
    } finally {
      running.delete(name);
    }
  };
  const git = (/** @type {string} */ cwd, /** @type {string[]} */ args, /** @type {object} */ o) => hold(args, () => runGit(cwd, args, o));
  const exec = /** @type {typeof execFile} */ (
    /** @type {unknown} */ (
      (/** @type {string} */ file, /** @type {string[]} */ args, /** @type {any} */ o, /** @type {any} */ cb) => {
        void hold(args, () => new Promise((done) => execFile(file, args, o, (...res) => done(res)))).then((res) => cb(...res));
      }
    )
  );
  return { git, exec };
}

/** A temporary repository with one commit. @param {string} [prefix] */
export function repository(prefix = 'pb-wt-race-') {
  const top = tempDir(prefix);
  run(top, 'init', '-q', '-b', 'main');
  writeFileSync(join(top, 'a.txt'), 'a\n');
  run(top, 'add', '-A');
  run(top, 'commit', '-q', '-m', 'first');
  return top;
}
