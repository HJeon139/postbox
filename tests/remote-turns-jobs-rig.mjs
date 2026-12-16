// What the tests of background jobs left running on a host share (#1614; tests/remote-turns-jobs*.test.mjs): a recorded
// Claude Code run whose job outlives its reply, and a room whose agent has replied on its host with that job running.

import { fixtureLines } from './fake-daemon.mjs';
import { rig, until } from './remote-turns-helpers.mjs';

export const ALL = fixtureLines('background-done');
/** The run up to its result: its job is listed, and nothing more comes until the job ends. */
export const WAITING = ALL.slice(0, ALL.findIndex((l) => JSON.parse(l).type === 'result') + 1);
export const JOB = 'by2p2pps3';
/** What a turn with no background job prints. */
export const PLAIN = fixtureLines('block');

/** A room whose agent has replied on its host, with its job still running there. @param {object} [o] */
export async function replied({ lines = WAITING, ...o } = {}) {
  const r = rig({ daemon: { lines, ...o } });
  r.rt.remote.jobsPollMs = 5;
  r.rt.sendMessage(r.t.id, { text: 'Run the tests.' });
  await until(() => r.store.items(r.t.id).some((/** @type {any} */ i) => i.kind === 'agent' && i.text), 'the reply');
  r.d.lines = PLAIN; // what its later turns print
  return r;
}
export const jobs = (/** @type {any} */ r) => r.se().jobs ?? [];
export const stopsKeeping = (/** @type {any} */ r) => r.d.received.filter((/** @type {any} */ m) => m.type === 'stop' && m.keep);
export const checks = (/** @type {any} */ r) => r.rt.delivery.inbox(r.se().id).filter((/** @type {any} */ e) => e.source === 'check');
