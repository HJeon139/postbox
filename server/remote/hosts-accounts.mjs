// Asking a host which account each harness there is signed in to (#2484): `accounts`, answered by `accounted`
// (shared/remote-protocol-accounts.mjs), so a host signed in to the same account as this computer shares its quota bar
// (server/quota-accounts.mjs). It uses only the host manager’s own methods (hosts.mjs), over the link there is now: a
// turn there keeps it connected, and a host not connected is asked at its next turn.

import { message, refusesType } from '../../shared/remote-protocol.mjs';

/** How long Postbox waits for `accounted`: the daemon’s own limit per harness, plus the round trip. */
export const ACCOUNTED_WAIT_MS = 45_000;

/**
 * Each harness’s account fingerprint, by name, as the host says now. Empty when the host isn’t connected, doesn’t
 * answer in time, or is a daemon from before `accounts`, which refuses it: that host’s bars stay its own. Never rejects.
 * @param {any} hosts  the host manager @param {string} hostId @param {string} salt  the run’s (quota-accounts.mjs)
 * @param {number} [waitMs] @returns {Promise<Map<string, string | null>>}
 */
export function askAccounts(hosts, hostId, salt, waitMs = ACCOUNTED_WAIT_MS) {
  /** @type {any} */
  const l = hosts.link?.(hostId);
  if (!l?.connected) return Promise.resolve(new Map());
  const why = Symbol('which accounts its harnesses use');
  hosts.need(hostId, why);
  return new Promise((resolve) => {
    /** @param {any[]} harnesses */
    const done = (harnesses) => {
      clearTimeout(timer);
      l.off('message', onMessage);
      l.off('state', onState);
      hosts.release(hostId, why);
      resolve(new Map(harnesses.map((h) => [h.name, h.account])));
    };
    const onMessage = (/** @type {any} */ msg) => {
      if (msg.type === 'accounted') done(msg.harnesses);
      else if (refusesType(msg, 'accounts') || (msg.type === 'error' && msg.re === 'accounts')) done([]);
    };
    const onState = () => !l.connected && done([]);
    const timer = setTimeout(() => done([]), waitMs);
    timer.unref?.();
    l.on('message', onMessage);
    l.on('state', onState);
    let sent = false;
    try {
      sent = l.send(message('postbox-to-daemon', 'accounts', { salt }));
    } catch (e) {
      console.error(`Postbox couldn’t ask host ${hostId} which accounts its harnesses use:`, e);
    }
    if (!sent) done([]);
  });
}
