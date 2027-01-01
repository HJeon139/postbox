// Stopping every turn as Postbox shuts down, and what each leaves for the restart. server/turn-stop.mjs stops one turn,
// and re-exports this for Runtime’s stopTurns.

import { stopIdleProcess } from './live-stop.mjs';
import { wakeAfterShutdown, workAtShutdown } from './live-wakes.mjs';

/**
 * When Postbox shuts down: every turn’s CLI runs in its own process group, and so do the jobs Postbox kept running,
 * so they’d outlive it. Each is stopped, jobs too, and this waits for the kept jobs to go, up to 5 s
 * (kept-jobs.mjs), then for the turns’ processes, and those between turns, to exit, up to graceMs.
 * @param {any} rt  the runtime
 * @param {{ graceMs?: number }} [opts]
 */
export async function stopTurns(rt, { graceMs = 4000 } = {}) {
  rt.running.close();
  // A turn on a remote host doesn’t need Postbox: it goes on there, and is attached again after the restart (#120).
  // A stop that fails is logged, and the others still happen: one turn’s failure mustn’t leave the other turns’ CLIs,
  // the hosts’ link or the kept jobs running.
  const failed = (what, e) => console.error(`Postbox couldn’t stop ${what} cleanly as it shut down: ${e.message}`);
  for (const [id, turn] of [...rt.turns]) {
    if (turn.remote) continue;
    try {
      // Read before the stop settles it: the message given again after the start says nothing of it (#2898).
      const work = workAtShutdown(rt, id, turn);
      rt.stop(id, { silent: true, by: 'shutdown' });
      keepResend(rt, id);
      wakeAfterShutdown(rt, id, work);
    } catch (e) {
      failed(`the turn of session ${id}`, e);
    }
  }
  // A process that ran on past its last turn, with no turn now: it and its jobs stop too, or they’d outlive Postbox.
  for (const id of [...rt.running.executions.keys()]) {
    try {
      // Its agent is idle, and nothing would start a turn after the restart: one wakes it there (live-wakes.mjs).
      const work = workAtShutdown(rt, id);
      if (stopIdleProcess(rt, id, { by: 'shutdown' })) wakeAfterShutdown(rt, id, work);
    } catch (e) {
      failed(`the background process of session ${id}`, e);
    }
  }
  try {
    rt.remote.close();
  } catch (e) {
    failed('the hosts’ link', e);
  }
  await rt.stopKeptJobs(Object.keys(rt.s.sessions), 'Postbox stopped it as it shut down.').catch((e) => failed('the background jobs it kept running', e));
  /** @type {NodeJS.Timeout|undefined} */
  let timer;
  const late = new Promise((r) => {
    timer = setTimeout(r, graceMs);
  });
  // A process between turns too: what it runs may be stopped only as it exits (stopTurn), and would outlive Postbox.
  const idle = [...rt.running.executions.keys()].map((id) => rt.running.processExit(id));
  await Promise.race([Promise.all([...[...rt.exiting.values()].map((x) => x.turn.exited), ...idle]), late]);
  clearTimeout(timer);
  // A deleted agent’s memory waits for its stopped turn to exit (#1797). Postbox waits no longer, so its forget starts
  // now, unawaited: a turn that never exits would otherwise keep that memory on disk for good.
  rt.running.releaseWaits();
  // Last: a stopped turn’s end may have queued an archive pass, whose file mustn’t land after the store closes (#305).
  await rt.work.stopArchive();
}

/**
 * Marks each entry the shutdown’s stopped turn took with that turn (`shutdownTurn`), and leaves it taken: a shutdown isn’t
 * a loss, so Delivery’s start reopens it as it was, neither using up its one resend nor failing one a loss sent again
 * (server/entry-resend.mjs, #2644). The mark decides the start only while that turn’s take holds; its agent hears
 * “sent again” for good.
 * @param {any} rt @param {string} sessionId
 */
function keepResend(rt, sessionId) {
  for (const e of rt.delivery.inbox(sessionId)) if (e.state === 'taken') rt.delivery.patch(e, { shutdownTurn: e.takenBy });
}
