// What the specs of a failed agent that works again share (#2646): scripted turns, and the agent’s own scheduled wake.

import { fireScheduledWake } from '../server/scheduled-wakes.mjs';
import { settle, sleep } from './side-threads-fixture.mjs';

/** A turn that fails. */
export const boom = async () => {
  throw new Error('The agent stopped: something went wrong.');
};

/** A turn that goes well. @param {any} c */
export const fine = async (c) => c.text('Checked: the run is fine.');

/**
 * Fires a scheduled wake of @alpha’s now, its turn scripted by `step`, and waits for it to settle unless `wait` is false.
 * @param {any} f  the side-threads fixture @param {(c: any) => Promise<void>} step @param {{ wait?: boolean }} [o]
 */
export async function wake(f, step, { wait = true } = {}) {
  await sleep(2); // a good end in the failed reply’s own millisecond reads as before it (worked-past.mjs)
  const sc = f.rt.schedule(f.alpha.id, { inMs: 60_000, note: 'Check the run.' });
  clearTimeout(f.rt.timers.get(sc.id));
  f.adapter.next.push(step);
  fireScheduledWake(f.rt, sc);
  if (wait) await settle(f.rt);
}
