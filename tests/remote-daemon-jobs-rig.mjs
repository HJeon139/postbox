// What the host daemon’s tests of a turn’s background jobs share (#1614; tests/remote-daemon-jobs*.test.mjs): two jobs and
// their process groups, a daemon with one turn running them, and the quiet second before its CLI is killed.

import { readFileSync } from 'node:fs';
import { KEEP_QUIET_MS } from '../server/remote/host/daemon-constants.mjs';
import { TURN_FILES } from '../shared/remote-protocol.mjs';
import { fakeClock, hello, setup, startMsg, waitFor } from './remote-daemon-setup.mjs';

export const KEEP = [
  { id: 'b1', command: 'npm test' },
  { id: 'b2', command: 'sleep 9' },
];
export const GROUPS = [
  {
    id: 'b1',
    groups: [
      { pgid: 7001, startTime: 5 },
      { pgid: 7002, startTime: 6 },
    ],
  },
  { id: 'b2', groups: [{ pgid: 7003, startTime: 7 }] },
];

/** Waits for the timer of a turn about to be ended, then lets its quiet second pass. @param {ReturnType<typeof fakeClock>} clock */
export async function quiet(clock) {
  await waitFor(() => clock.queue.some((t) => t.at === clock.mono() + KEEP_QUIET_MS));
  await clock.tick(KEEP_QUIET_MS);
}

/** A daemon with one turn running and the jobs above under it, on a clock the test moves. @param {any} [o] */
export async function running({ clock = fakeClock(), ...o } = {}) {
  const s = setup({ clock, ...o });
  s.state.jobGroups = GROUPS;
  const c = await hello(s);
  c.send('start', startMsg('t1'));
  await c.msgs.next('started');
  return { s, c, clock, pid: JSON.parse(readFileSync(s.p.turn('t1', TURN_FILES.runner), 'utf8')).pid };
}
