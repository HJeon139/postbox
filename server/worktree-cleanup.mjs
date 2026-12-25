// When Postbox clears the worktrees of deleted agents and projects (#2230, designs/architecture/disk.md, “Agents’
// worktrees”): as it starts, and a little after a persona or a project is deleted. In the background, one pass at a
// time, and never on a request, since a pass runs git over whole folders. adapters/worktree-sweep.mjs decides what goes.

import { deletedWorktrees, sweepWorktrees } from './adapters/worktree-sweep.mjs';
import { sweepKept } from './child-kept.mjs';

/** How long after a delete the pass waits, at least: what the deleted agent’s processes started may still be exiting. */
const AFTER_DELETE_MS = 15_000;

/**
 * @param {import('./store.mjs').Store} store @param {string} workRoot
 * @param {{ exec?: typeof import('node:child_process').execFile, delayMs?: number, log?: (line: string) => void, exits?: () => Promise<unknown> }} [o]
 *   exits: settles once the deleted agents’ processes have exited
 */
export function startWorktreeCleanup(store, workRoot, { exec, delayMs = AFTER_DELETE_MS, log = console.warn, exits = async () => {} } = {}) {
  const stopped = new AbortController();
  const closing = new Promise((done) => stopped.signal.addEventListener('abort', done));
  /** @type {Set<string>} */ const said = new Set(); // each line once, not at every pass
  const once = (/** @type {string} */ line) => {
    if (!said.has(line)) log(line);
    said.add(line);
  };
  let running = Promise.resolve();
  /** @type {NodeJS.Timeout | null} */ let timer = null;

  const pass = () => {
    timer = null;
    // Who’s gone is read now, not when the pass before this one ends: an agent deleted meanwhile has a wait of its own.
    const listed = deletedWorktrees(store, workRoot).catch((e) => {
      once(`Postbox couldn’t list the worktrees of deleted agents: ${e.message}. It tries again at its next start.`);
      return [];
    });
    running = running.then(async () => {
      const gone = await listed;
      // Not while a deleted agent’s turn or live process still exits (#1797, #1975), unless Postbox closes first.
      await Promise.race([exits(), closing]);
      // A persona or project is gone because the store says so, so one that lost some of its log says nothing.
      if (stopped.signal.aborted || store.state.incomplete) return;
      await sweepWorktrees(store, workRoot, gone, { signal: stopped.signal, log: once, exec });
      // And temporary agents’ kept files whose conversation is gone (child-kept.mjs, #2594).
      await sweepKept(store, workRoot).catch((e) =>
        once(`Postbox couldn’t clear the kept files of deleted conversations: ${e.message}. It tries again at its next start.`),
      );
    });
  };
  const unsubscribe = store.subscribe((ev) => {
    if (ev.type !== 'remove' || !['persona', 'project'].includes(ev.data?.kind)) return;
    if (timer) clearTimeout(timer); // the last delete’s agent gets the whole wait too
    timer = setTimeout(pass, delayMs).unref();
  });
  pass();

  return {
    /** Settles once no pass runs. */
    done: () => running,
    /** Stops the pass that runs, its git included: the next start finishes a removal that was cut off. */
    stop() {
      stopped.abort();
      unsubscribe();
      if (timer) clearTimeout(timer);
      return running;
    },
  };
}
