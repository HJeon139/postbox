// The messages that ask a host which account each harness there is signed in to, so a host signed in to the same
// account as this computer shares its quota bar (#2484; designs/architecture/adapters.md, “Quota: each backend’s usage,
// in the composer”). Only an HMAC of the account, keyed by the run’s salt, crosses: never what names it. An older
// daemon refuses `accounts` (designs/architecture/remote-protocol.md, “Messages added without a new version”).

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
