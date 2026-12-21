// A stop whose host never confirmed it, told to the turn the person stopped (#2081). A remote Codex turn’s app-server
// may outlive the daemon’s stop and hold the agent’s Codex thread, so the next message fails with “already has an active
// writer”. The adapter learns that only REMOTE_STOP_MS after the Stop (process-group.mjs, stopRemote), when the stopped
// turn has long ended and its failure would be lost (turn-finish.mjs, endTurn returns for a closed turn). So the
// adapter hands it to this hook, which puts it on that turn’s stopped reply, as a hung host turn’s reply says why
// (remote/turns-end.mjs, stoppedHung).

import { clock } from './remote/turns-shared.mjs';

/**
 * The hook a turn’s adapter calls when its host never confirmed the stop: on a turn the person stopped with Stop
 * (turn.pressedStop, turn-stop.mjs’s requestStop), its stopped reply says so, with what to do. Only that turn’s own
 * replies, so a turn the session started since (after the Stop’s watchdog let it go) is left alone. Any other stop (a
 * hung host turn, a run clock, a store outage, a parent closing its child, Send now) or a turn that ended on its own
 * isn’t told: the adapter logs it, and the runtime asks the host again at each reconnect either way
 * (remote/turns-stops.mjs).
 * @param {any} rt  the runtime @param {any} turn
 */
export function stopUnreachedHook(rt, turn) {
  return {
    /** @param {Error} err  the adapter’s words for it @returns {boolean} whether the reply says it */
    stopUnreached(err) {
      if (!turn.pressedStop || !rt.store.writable) return false;
      const own = rt.store.pending.items(turn.threadId).filter((/** @type {any} */ it) => it.turnId === turn.id && it.kind === 'agent');
      const stopped = own.filter((/** @type {any} */ it) => it.status === 'stopped');
      const replies = stopped.length ? stopped : own.slice(-1);
      // The note takes the place of the reply’s “Stopped by you at HH:MM” tag (app/js/thread.mjs), so it starts with
      // the same words and time.
      for (const it of replies) {
        const said = `Stopped by you at ${clock(it.stoppedAt ?? it.at)}.`;
        rt.threads.patchItem(turn.threadId, it.id, { note: `${said} ${err.message}` });
      }
      return replies.length > 0;
    },
  };
}
