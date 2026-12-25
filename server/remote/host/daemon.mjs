// The daemon on a remote host (#120): it speaks shared/remote-protocol.mjs’s postbox-to-daemon and daemon-to-postbox
// channels, starts each turn as a runner (runner.mjs), and stops a turn only while its runner is still the process
// runner.json names (designs/architecture/remote-hosts.md, “The daemon”, “Locks on the host” and “Postbox and the
// daemon”). Its log is its stderr: stdout carries protocol messages only.
//
// The functions its daemon-*.mjs modules export take its state (`d`, daemon-constants.mjs’s Daemon, which
// daemon-create.mjs’s createDaemon makes) first, except the `host` program (daemon-main.mjs), its locks
// (daemon-locks.mjs), createDaemon itself, the replies, which take a connection (daemon-reply.mjs), and helpers that
// need less: daemon-files.mjs’s exists, sizeOf and ensureToken, and daemon-write.mjs’s defaultWriteRunner. This file
// re-exports what they offer outside the daemon.

export {
  ASK_TIMEOUT_MS,
  EXIT,
  HOST_ENTRY,
  LOCK_STALE_MS,
  POLL_MS,
  REMOVE_WAIT_MS,
  RUNNER_START_MS,
  SERVE_START_MS,
  STOP_GRACE_MS,
} from './daemon-constants.mjs';
export { createDaemon } from './daemon-create.mjs';
export { ensureToken } from './daemon-files.mjs';
export { dropLock, takeDaemonLock, takeLock } from './daemon-locks.mjs';
export { main, tryConnect } from './daemon-main.mjs';
export { defaultWriteRunner } from './daemon-write.mjs';

/**
 * @typedef {import('./daemon-constants.mjs').Broker} Broker
 * @typedef {import('./daemon-constants.mjs').ShimSeam} ShimSeam
 * @typedef {import('./daemon-constants.mjs').TurnFound} TurnFound
 * @typedef {import('./daemon-main.mjs').MainOpts} MainOpts
 * @typedef {import('./daemon-locks.mjs').LockProc} LockProc
 */
