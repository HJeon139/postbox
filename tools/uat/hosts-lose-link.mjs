// #2294’s host-mode fault, lose-link (tests/uat/e2e/README.md, “Host mode”). A link gives up only on a failure Postbox
// doesn’t retry (server/remote/ssh-failures.mjs, FAILURE_KINDS), so the host’s launcher is made unable to run for a
// moment (ssh exits 126, could-not-start) while the daemon and the turn go on.

import { sleep } from '../browser.mjs';
import { reconnect } from './driver-hosts.mjs';
import { recovery } from './hosts-recovery.mjs';
import { onHost, SCRIPTS } from './hosts-ssh.mjs';

/** How long the link has to give up once its ssh is gone: its first try again comes within seconds. */
const GIVE_UP_MS = 60_000;

/**
 * Cuts Postbox off the host until its link gives up, and lets it connect again. Refused on a host that had Postbox
 * before this run, as remove-postbox is: its launcher isn’t this run’s. The launcher is put back whatever happens.
 * @param {import('./hosts-run.mjs').HostRun} hr @param {import('./hosts-run.mjs').RunHost} h
 * @param {{ cut: () => string[], run?: typeof onHost, wait?: (ms: number) => Promise<unknown>, now?: () => number }} o
 *   cut: kills the run’s Postbox’s ssh to the host, and says which processes
 * @returns {Promise<{ killed: string[], gaveUp: boolean, states: any[], recovered: boolean|null }>}
 */
export async function loseLink(hr, h, { cut, run = onHost, wait = sleep, now = Date.now }) {
  if (h.replaceInstall) throw new Error(`lose-link is refused on ${h.label}: Postbox was there before this run (--replace-host-install).`);
  const at = now();
  const must = async (/** @type {string} */ script, /** @type {string} */ what) => {
    const r = await run(h.destination, script);
    if (r.code !== 0) throw new Error(`Couldn’t ${what} Postbox’s launcher on ${h.label}: ${r.stderr || `exit ${r.code}`}`);
  };
  /** @type {string[]} */
  let killed = [];
  let gaveUp = false;
  try {
    await must(SCRIPTS.launcherOff, 'turn off');
    killed = cut();
    const failed = () => (hr.hostStates?.() ?? []).some((e) => e.id === h.id && e.at >= at && e.state === 'failed');
    while (killed.length && !(gaveUp = failed()) && now() < at + GIVE_UP_MS) await wait(250);
  } finally {
    await must(SCRIPTS.launcherOn, 'put back');
  }
  if (!killed.length) return { killed, gaveUp, states: [], recovered: null };
  await reconnect(hr.kit, /** @type {string} */ (h.id));
  return { killed, gaveUp, ...(await recovery(hr, h, at, { wait, now })) };
}
