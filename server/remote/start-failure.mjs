// A host’s failure as Postbox passes it on to an agent, an item or the log (#732): its kind, in a fixed sentence of
// Postbox’s. The failure’s own text can quote ssh’s stderr from this computer, which can name a path here (a bad
// ~/.ssh/config, a changed key’s known_hosts line), so those words stay on the host’s status, shown in Settings › Hosts.

import { SshFailure } from './ssh-failures.mjs';

/**
 * What a caller didn’t do, as a clause after “so” (`so`), and what to do once the host is put right, after “then”
 * (`andThen`), such as `this turn didn’t start` and `press Retry`. `where`, for a kind whose sentence names no place
 * for that, says where it’s done, such as `from its card in Settings › Hosts`. `retries: false` says the next step
 * doesn’t try again, as a done agent’s close doesn’t, so no sentence says what to do if it ends the same way.
 * @typedef {{ so: string, andThen: string, where?: string, retries?: boolean }} After
 */

/** Where the next step is done, after it, or nothing. @param {string | undefined} where */
const there = (where) => (where ? ` ${where}` : '');

/**
 * What Postbox says of a host’s failure, by its kind (FAILURE_KINDS, ssh-failures.mjs): what happened, and what to do
 * next. `how` is ssh’s exit status or signal, in parentheses, or nothing; `changed` says a host key changed, rather
 * than being new here, which is a yes or no of the failure’s, not ssh’s words.
 * @type {Readonly<Record<string, (name: string, how: string, changed: boolean, after: After) => [string, string]>>}
 */
const SAID = Object.freeze({
  'sign-in': (name, _how, _changed, { so, andThen, where }) => [
    `Postbox couldn’t sign in to ${name}, so ${so}.`,
    `Sign in to it once in a terminal with ssh, then ${andThen}${there(where)}.`,
  ],
  'host-key': (name, _how, changed, { so, andThen }) =>
    changed
      ? [
          `${name}’s host key has changed since this computer last connected, so ssh refused it, and ${so}. The host may have been rebuilt, or someone may be intercepting the connection.`,
          `Check the new key with whoever runs ${name} before you trust it, then open ${name} in Settings › Hosts to see what to do, and ${andThen}.`,
        ]
      : [
          `ssh doesn’t know ${name}’s host key yet, and won’t accept a new one without asking, so ${so}.`,
          `Open ${name} in Settings › Hosts to see how to check and accept it, then ${andThen}.`,
        ],
  unreachable: (name, _how, _changed, { so, andThen, where }) => [
    `Postbox couldn’t reach ${name}, so ${so}.`,
    `Check that it’s running and that this computer can reach its network, then ${andThen}${there(where)}.`,
  ],
  'not-installed': (name, _how, _changed, { so, andThen }) => [
    `This Postbox’s host program isn’t installed on ${name}, so ${so}.`,
    `Install it from ${name}’s card in Settings › Hosts, then ${andThen}.`,
  ],
  'could-not-start': (name, _how, _changed, { so, andThen }) => [
    `Postbox’s host program is on ${name}, but the host’s login shell couldn’t start it, so ${so}.`,
    `Open ${name} in Settings › Hosts to see what the host said, fix that there, then ${andThen}.`,
  ],
  version: (name, _how, _changed, { so, andThen }) => [
    `The Postbox daemon on ${name} speaks another version of the protocol, so ${so}.`,
    `Install this Postbox’s version from ${name}’s card in Settings › Hosts, then ${andThen}.`,
  ],
  'bad-token': (name, _how, _changed, { so, andThen }) => [
    `The daemon on ${name} didn’t accept this Postbox’s token, so ${so}.`,
    `Reinstall Postbox from ${name}’s card in Settings › Hosts, then ${andThen}.`,
  ],
  busy: (name, _how, _changed, { so, andThen }) => [
    `Another Postbox is using ${name}, so ${so}.`,
    `Take over ${name} from its card in Settings › Hosts, then ${andThen}.`,
  ],
  'no-node': (name, _how, _changed, { so, andThen, where }) => [
    `Postbox’s host program needs Node 22 or later on ${name}, and didn’t find it, so ${so}.`,
    `Install Node 22 or later there, or set its Node path in ${name}’s settings, then ${andThen}${there(where)}.`,
  ],
  settings: (name, _how, _changed, { so, andThen, where }) => [
    `Postbox can’t connect to ${name} with its settings, so ${so}.`,
    `Change them in ${name}’s settings, then ${andThen}${there(where)}.`,
  ],
  ended: (name, _how, _changed, { so, andThen, retries = true }) => [
    `The Postbox daemon on ${name} closed the connection, so ${so}.`,
    retries
      ? `${andThen[0].toUpperCase()}${andThen.slice(1)}. If it ends the same way, open ${name} in Settings › Hosts to see what the host said.`
      : `Open ${name} in Settings › Hosts to see what the host said, then ${andThen}.`,
  ],
  failed: (name, how, _changed, { so, andThen }) => [
    `Postbox’s host program failed on ${name}, or ssh failed on the way there${how}, so ${so}.`,
    `Open ${name} in Settings › Hosts to see what ssh or the host said, then ${andThen}.`,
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
 * A host’s failure in Postbox’s words, as `after` passes it on: a copy with the same kind, `retry` and `code`, so what
 * follows is decided as before, and without ssh’s stderr. A copy, since the host manager’s failure is also the host’s
 * status. Anything else, such as Postbox’s own error for a renamed host, is returned as it is.
 * @param {any} e @param {string} name  the host’s @param {After} after
 */
export function inPostboxWords(e, name, after) {
  if (!(e instanceof SshFailure)) return e;
  const { code, signal, changed } = e.detail ?? {};
  const [what, next] = (SAID[e.kind] ?? SAID.failed)(name, howItEnded(code, signal), changed === true, after);
  const kept = new SshFailure(e.kind, `${what} ${next}`, next, changed === true ? { code, signal, changed } : { code, signal });
  // `code` is set on some failures after they’re made, such as link()’s not-installed.
  const set = /** @type {any} */ (e).code;
  return set === undefined ? kept : Object.assign(kept, { code: set });
}

/** What a turn whose start failed says it didn’t do, and what to do then. */
const AT_START = Object.freeze({ so: 'this turn didn’t start', andThen: 'press Retry' });

/**
 * A host’s failure as a turn’s start throws it on: how the turn ends (a network failure goes again, Retry, the
 * session’s need) is decided as before. @param {any} e @param {string} name  the host’s
 */
export const startFailure = (e, name) => inPostboxWords(e, name, AT_START);

/**
 * An install’s failure on this computer’s side rather than the host’s, such as one keeping the host’s token, for a
 * caller that waited for it: in Postbox’s words, with its `code` kept, since Node’s own words name a path here. A
 * host’s failure goes on as it is, for the caller to word, and so does Postbox’s own for a host that’s gone (`no-host`).
 * @param {any} e @param {string} name  the host’s
 */
export function installFailure(e, name) {
  if (e instanceof SshFailure || e?.code === 'no-host') return e;
  const said = new Error(
    `Postbox couldn’t install its host program on ${name}: something failed on this computer. Install it from ${name}’s card in Settings › Hosts to see what.`,
  );
  return e?.code === undefined ? said : Object.assign(said, { code: e.code });
}

/**
 * A failure to read or write what this Postbox keeps for a host on this computer, such as its token, in Postbox’s
 * words, with its `code` kept, since Node’s own words name a path here, and a turn’s start, a model try and
 * start_agent pass it on. @param {any} e @param {string} name  the host’s
 */
export function keptFailure(e, name) {
  const said = new Error(
    `Postbox couldn’t read what it keeps for ${name} in its data folder on this computer, so it didn’t connect to ${name}. Check that Postbox can read and write its data folder, then try again.`,
  );
  return e?.code === undefined ? said : Object.assign(said, { code: e.code });
}

/**
 * A host’s failure for a log line: a fixed sentence that names the host and the failure’s kind, never ssh’s words;
 * anything else by its own message.
 * @param {any} e @param {string} name  the host’s
 */
export const loggedFailure = (e, name) => (e instanceof SshFailure ? `the connection to ${name} failed (${e.kind})` : String(e?.message ?? e));
