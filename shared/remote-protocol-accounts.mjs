// The messages that ask a host which account each harness there is signed in to (#2484; designs/architecture/adapters.md,
// “Quota: each backend’s usage, in the composer”), so a host signed in to the same account as this computer shares its
// quota bar:
// - `accounts { salt }` asks the daemon, which reads each harness it found by that harness’s own command
//   (server/remote/host/harness-account.mjs), keeping an answer for ACCOUNT_KEEP_MS. salt is a random value Postbox
//   makes for each run.
// - `accounted { harnesses }` answers it, one entry per harness it can read: its name, and its account as an
//   HMAC-SHA256 keyed by salt, or null when it named none. Never the email or organization the harness gave.
// New without a version number, as `models` is: a daemon from before it refuses it as a message it doesn’t carry, and
// Postbox reads that as no account known, so that host keeps bars of its own.

import { fields, list, oneOf, unique } from './remote-protocol-checks.mjs';
import { HARNESSES } from './remote-protocol-constants.mjs';

/** A fingerprint’s shape, and a run’s salt’s: 32 bytes in hex. */
export const ACCOUNT_RE = /^[0-9a-f]{64}$/;

/** How long a daemon keeps a harness’s answer, so the turns that start together ask it once. */
export const ACCOUNT_KEEP_MS = 60_000;

/** `accounts { salt }`. @param {any} m */
export const checkAccountsAsked = (m) =>
  fields(m, 'accounts', ['salt']) || (typeof m.salt === 'string' && ACCOUNT_RE.test(m.salt) ? '' : 'accounts.salt must be 64 hex digits.');

/** `accounted { harnesses: [{ name, account }] }`. @param {any} m */
export function checkAccounted(m) {
  return (
    fields(m, 'accounted', ['harnesses']) ||
    list(m.harnesses, 'accounted.harnesses', HARNESSES.length, (h, i) => {
      const at = `accounted.harnesses[${i}]`;
      return (
        fields(h, at, ['name', 'account']) ||
        oneOf(h.name, `${at}.name`, HARNESSES) ||
        (h.account === null || (typeof h.account === 'string' && ACCOUNT_RE.test(h.account)) ? '' : `${at}.account must be a fingerprint or null.`)
      );
    }) ||
    unique(
      m.harnesses.map((/** @type {any} */ h) => h.name),
      'accounted.harnesses',
      'harness',
    )
  );
}
