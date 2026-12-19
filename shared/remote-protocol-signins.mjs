// What a host says of each harness’s sign-in (#1608): `signed`, the answer to `signins` (shared/remote-protocol.mjs).
// Moved from remote-protocol-channels-postbox.mjs.

import { fields, id, int, list, oneOf, opt, unique } from './remote-protocol-checks.mjs';
import { HARNESSES, SIGN_IN_STATES } from './remote-protocol-constants.mjs';

/** { harnesses: [{ name, state, method?, expiresAt? }] }: each found harness’s sign-in, as its status command said (#1608). @param {any} m */
export const checkSigned = (m) =>
  fields(m, 'signed', ['harnesses']) ||
  list(m.harnesses, 'signed.harnesses', HARNESSES.length, (h, i) => {
    const at = `signed.harnesses[${i}]`;
    return (
      fields(h, at, ['name', 'state'], ['method', 'expiresAt']) ||
      oneOf(h.name, `${at}.name`, HARNESSES) ||
      oneOf(h.state, `${at}.state`, SIGN_IN_STATES) ||
      // A method is a short name such as claude.ai or BuilderId: the ID shape keeps an email or a path out.
      opt(h.method, (v) => id(v, `${at}.method`)) ||
      opt(h.expiresAt, (v) => (v === null ? '' : int(v, `${at}.expiresAt`, 0, Number.MAX_SAFE_INTEGER)))
    );
  }) ||
  unique(
    m.harnesses.map((/** @type {any} */ h) => h.name),
    'signed.harnesses',
    'harness',
  );
