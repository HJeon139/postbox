// Postbox’s `remove` (#120; designs/architecture/remote-hosts.md, “Postbox and the daemon” and “Files and cleanup”):
// every running turn stopped and waited for, then ~/.postbox-remote deleted (cleanup.mjs), `removed` said, and the
// daemon’s exit.

import { TURN_FILES, validateRunnerRecord } from '../../../shared/remote-protocol.mjs';
import { readJson } from './daemon-files.mjs';
import { killJobs } from './daemon-jobs.mjs';
import { fail, send } from './daemon-reply.mjs';
import { scan } from './daemon-scan.mjs';
import { stopTurn } from './daemon-stop.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */

/**
 * `remove`: stops every running turn, waits for them to end (Stop’s grace period, then REMOVE_WAIT_MS at most),
 * deletes ~/.postbox-remote (cleanup.mjs refuses one that isn’t the home folder’s own), says `removed`, and exits.
 * @param {Daemon} d @param {Conn} c
 */
export async function remove(d, c) {
  d.removing = true;
  const bad = await d.cleanup.rootProblem();
  if (bad) {
    d.removing = false;
    return fail(c, 'internal', bad, 'remove');
  }
  const { still, unsure } = await stopAll(d);
  // A runner still alive after Stop (stuck in the kernel, say) keeps everything: deleting its records and the token
  // would leave it running with nothing on either machine able to stop it. The laptop keeps the host, and the person
  // can remove it again once the turn has ended. One it can’t tell has gone keeps everything too (#1606).
  if (still.length || unsure.length) {
    d.removing = false;
    const why = stillWhy(d, still, unsure);
    d.log(why);
    return fail(c, 'internal', why, 'remove');
  }
  // A kept job is matched by its record, which the removal deletes, and the log with it: one that can’t be told keeps both.
  const untold = await killJobs(d);
  if (untold.length) {
    d.removing = false;
    const why = `This host’s processes can’t be listed, so Postbox can’t tell whether the background jobs kept from ${untold.length === 1 ? 'turn' : 'turns'} ${untold.join(', ')} still run, and nothing was removed. Try again.`;
    d.log(why);
    return fail(c, 'internal', why, 'remove');
  }
  for (const x of d.conns) for (const f of x.follows.values()) f.stop();
  try {
    await d.cleanup.removeAll((pid) => d.kill(pid, 'SIGTERM'));
  } catch (e) {
    d.removing = false;
    return fail(c, 'internal', `Couldn’t remove Postbox from this host: ${e.message}`, 'remove');
  }
  await send(c, 'removed', {});
  for (const x of [...d.conns]) x.close();
  d.closed = true;
  if (d.idleTimer) d.timers.clearTimeout(d.idleTimer);
  if (d.sweepTimer) d.timers.clearTimeout(d.sweepTimer);
  d.onRemoved();
}

/** Why a removal stopped: the turns still running, then those it can’t tell have ended. @param {Daemon} d @param {string[]} still @param {string[]} unsure */
function stillWhy(d, still, unsure) {
  const turns = (/** @type {string[]} */ t) => `${t.length === 1 ? 'turn' : 'turns'} ${t.join(', ')}`;
  const ran = still.length
    ? `${turns(still)} ${still.length === 1 ? 'was' : 'were'} still running ${Math.round((d.stopGraceMs + d.removeWaitMs) / 1000)} s after Stop`
    : '';
  const untold = unsure.length
    ? `Postbox can’t tell whether ${turns(unsure)} still ${unsure.length === 1 ? 'runs' : 'run'}, since this host’s process facts can’t be read`
    : '';
  const text = [ran, untold].filter(Boolean).join(', and ');
  return `${text[0].toUpperCase()}${text.slice(1)}, so nothing was removed.${unsure.length ? ' Try again once they can be read.' : ''}`;
}

/**
 * Stops every running turn and waits for their runners to go, for Stop’s grace period and REMOVE_WAIT_MS at most.
 * Returns the turns whose runner is still there, and those it can’t tell of when the wait ends.
 * @param {Daemon} d @returns {Promise<{ still: string[], unsure: string[] }>}
 */
async function stopAll(d) {
  // A start already under way on another connection finishes first (no new one gets past `removing`), so its turn
  // is scanned and stopped like the rest, never launched from files this removal deleted.
  while (d.starting.size) await Promise.all(d.starting.values());
  const records = [];
  for (const t of (await scan(d)).filter((x) => x.state === 'running')) {
    await stopTurn(d, t.turn);
    const rec = validateRunnerRecord(await readJson(d, d.p.turn(t.turn, TURN_FILES.runner)));
    if (rec.ok) records.push({ turn: t.turn, rec: rec.msg });
  }
  const live = async () => {
    const found = { still: /** @type {string[]} */ ([]), unsure: /** @type {string[]} */ ([]) };
    // By the runner’s own process, not exit.json: after its SIGKILL the daemon writes exit.json itself, whether or not
    // the runner actually went. One it can’t tell is waited for as one still there, and the wait’s end ends it (#1606).
    for (const r of records) {
      const same = await d.proc.sameProcess(r.rec);
      if (same) found.still.push(r.turn);
      else if (same === null) found.unsure.push(r.turn);
    }
    return found;
  };
  let found = await live();
  for (let i = Math.ceil((d.stopGraceMs + d.removeWaitMs) / d.pollMs); found.still.length + found.unsure.length && i > 0; i--) {
    await new Promise((resolve) => setTimeout(resolve, d.pollMs).unref());
    found = await live();
  }
  return found;
}
