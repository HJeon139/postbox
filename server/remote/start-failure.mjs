// A host turn whose start failed at the host’s link (#732), as its failed reply keeps it: the failure’s kind, with a
// fixed sentence for it in Postbox’s own words. The link’s own failure can quote ssh’s stderr from this computer, which
// can name a path here (a bad ~/.ssh/config, the known_hosts line of a changed key), and the reply is saved in the
// store’s log, drawn for anyone reading the conversation and read by agents, so those words go only to the host’s
// status, which the page shows live in Settings › Hosts.

import { SshFailure } from './ssh-failures.mjs';

/**
 * What a reply says when its turn’s start failed, by the failure’s kind (FAILURE_KINDS, ssh-failures.mjs): what happened,
 * and what to do next. `how` is ssh’s exit status or signal, in parentheses, or nothing; `changed` says a host key
 * changed, rather than being new here, which is a yes or no of the failure’s, not ssh’s words.
 * @type {Readonly<Record<string, (name: string, how: string, changed: boolean) => [string, string]>>}
 */
const SAID = Object.freeze({
  'sign-in': (name) => [`Postbox couldn’t sign in to ${name}, so this turn didn’t start.`, 'Sign in to it once in a terminal with ssh, then press Retry.'],
  'host-key': (name, _how, changed) =>
    changed
      ? [
          `${name}’s host key has changed since this computer last connected, so ssh refused it, and this turn didn’t start. The host may have been rebuilt, or someone may be intercepting the connection.`,
          `Check the new key with whoever runs ${name} before you trust it, then open ${name} in Settings › Hosts to see what to do, and press Retry.`,
        ]
      : [
          `ssh doesn’t know ${name}’s host key yet, and won’t accept a new one without asking, so this turn didn’t start.`,
          `Open ${name} in Settings › Hosts to see how to check and accept it, then press Retry.`,
        ],
  unreachable: (name) => [
    `Postbox couldn’t reach ${name}, so this turn didn’t start.`,
    'Check that it’s running and that this computer can reach its network, then press Retry.',
  ],
  'not-installed': (name) => [
    `This Postbox’s host program isn’t installed on ${name}, so this turn didn’t start.`,
    `Install it from ${name}’s card in Settings › Hosts, then press Retry.`,
  ],
  'could-not-start': (name) => [
    `Postbox’s host program is on ${name}, but the host’s login shell couldn’t start it, so this turn didn’t start.`,
    `Open ${name} in Settings › Hosts to see what the host said, fix that there, then press Retry.`,
  ],
  version: (name) => [
    `The Postbox daemon on ${name} speaks another version of the protocol, so this turn didn’t start.`,
    `Install this Postbox’s version from ${name}’s card in Settings › Hosts, then press Retry.`,
  ],
  'bad-token': (name) => [
    `The daemon on ${name} didn’t accept this Postbox’s token, so this turn didn’t start.`,
    `Reinstall Postbox from ${name}’s card in Settings › Hosts, then press Retry.`,
  ],
  busy: (name) => [`Another Postbox is using ${name}, so this turn didn’t start.`, `Take over ${name} from its card in Settings › Hosts, then press Retry.`],
  'no-node': (name) => [
    `Postbox’s host program needs Node 22 or later on ${name}, and didn’t find it, so this turn didn’t start.`,
    `Install Node 22 or later there, or set its Node path in ${name}’s settings, then press Retry.`,
  ],
  settings: (name) => [
    `Postbox can’t connect to ${name} with its settings, so this turn didn’t start.`,
    `Change them in ${name}’s settings, then press Retry.`,
  ],
  ended: (name) => [
    `The Postbox daemon on ${name} closed the connection, so this turn didn’t start.`,
    `Press Retry. If it ends the same way, open ${name} in Settings › Hosts to see what the host said.`,
  ],
  failed: (name, how) => [
    `Postbox’s host program failed on ${name}, or ssh failed on the way there${how}, so this turn didn’t start.`,
    `Open ${name} in Settings › Hosts to see what ssh or the host said, then press Retry.`,
  ],
});

/** The kinds a failed start is kept by, for the tests. */
export const START_FAILURE_KINDS = Object.freeze(Object.keys(SAID));

/** How ssh ended, in parentheses, or nothing. @param {number | null | undefined} code @param {string | null | undefined} signal */
function howItEnded(code, signal) {
  if (code != null) return ` (ssh exited with ${code})`;
  if (signal) return ` (ssh ended on ${signal})`;
  return '';
}

/**
 * A host’s failure as a turn’s start throws it on: a copy in Postbox’s words, with the same kind and `code`, so how the
 * turn ends (a network failure goes again, Retry, the session’s need) is decided as before, and without ssh’s stderr.
 * A copy, since the host manager’s failure is also the host’s status. Anything else is returned as it is.
 * @param {any} e @param {string} name  the host’s
 */
export function startFailure(e, name) {
  if (!(e instanceof SshFailure)) return e;
  const { code, signal, changed } = e.detail ?? {};
  const [what, next] = (SAID[e.kind] ?? SAID.failed)(name, howItEnded(code, signal), changed === true);
  const kept = new SshFailure(e.kind, `${what} ${next}`, next, changed === true ? { code, signal, changed } : { code, signal });
  // `code` is set on some failures after they’re made, such as link()’s not-installed.
  const set = /** @type {any} */ (e).code;
  return set === undefined ? kept : Object.assign(kept, { code: set });
}
