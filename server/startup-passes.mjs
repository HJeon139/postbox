// The passes of the start over what’s stored, in their order (server/index.mjs): each kept apart by startupPass, so a
// stored record one doesn’t expect stops only that pass (#2094).

import { join } from 'node:path';
import { settleInterrupted, stopStreaming } from './restart-sweep.mjs';
import { installRunClock, runClockOn } from './run-clock-install.mjs';
import { watchStalls } from './stall-wakes.mjs';
import { watchStandIn } from './stand-in.mjs';
import { watchStanding } from './standing-timers.mjs';
import { startupPass } from './startup-pass.mjs';

/** Runs each pass, once the runtime and its rooms are loaded. @param {any} rt @param {string} dataDir */
export function startupPasses(rt, dataDir) {
  // Each pass over what’s stored apart (startup-pass.mjs): one a stored record stops is logged, and Postbox starts.
  startupPass('settling the turns the restart cut off', () => settleInterrupted(rt));
  startupPass('failing the uploads the restart cut off', () => rt.uploads.restarted());
  startupPass('ending the replies still streaming', () => stopStreaming(rt));
  startupPass('setting the schedules again', () => rt.rearmSchedules());
  startupPass('watching for stalled rooms', () => watchStalls(rt)); // #1746
  startupPass('watching for rooms stuck on the person', () => watchStandIn(rt, join(dataDir, 'stand-in.jsonl'))); // #2590
  startupPass('listening for what still stands', () => watchStanding(rt)); // #2310
  if (runClockOn()) installRunClock(rt); // timed UAT trials only (#1526)
  startupPass('expiring the permission cards', () => rt.expireStalePermissions());
  startupPass('expiring the commands', () => rt.work.expireStale());
  startupPass('expiring the background jobs', () => rt.expireStaleJobs());
  startupPass('watching the mirrored sessions again', () => rt.rearmMirrors());
}
