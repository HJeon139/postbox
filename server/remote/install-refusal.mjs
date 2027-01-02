// A failed install from a reply (#732), as the reply keeps it: the failure’s kind and a fixed sentence for it, in
// Postbox’s own words. The installer’s own text can quote ssh’s stderr from this computer, which can name a path here
// (a bad ~/.ssh/config, the known_hosts line of a changed key), and the reply is saved and drawn for anyone reading the
// conversation, so that text goes only to the page that clicked, in the install confirm’s answer.

/**
 * What a reply says after a failed install, by the kind hostRefusal sets as `code` (host-status.mjs): each of
 * FAILURE_KINDS (ssh-failures.mjs) and host-renamed-busy. `error` follows “The install didn’t finish:” on the reply.
 */
const SAID = Object.freeze({
  'sign-in': ['Postbox couldn’t sign in to the host.', 'Sign in to it once in a terminal with ssh, then install again.'],
  'host-key': [
    'ssh didn’t accept the host’s key: it’s new to this computer, or it changed.',
    'Install from the host’s settings to see which, and what to check, then install again.',
  ],
  unreachable: ['Postbox couldn’t reach the host.', 'Check that it’s running and that this computer can reach its network, then install again.'],
  'not-installed': [
    'Postbox’s host program wasn’t found on the host after the install.',
    'Install again. If it fails the same way, install from the host’s settings to see what the host said.',
  ],
  'could-not-start': [
    'Postbox’s host program is on the host, but the host’s login shell couldn’t start it.',
    'Install from the host’s settings to see what the host said, fix that there, then install again.',
  ],
  version: [
    'The Postbox daemon on the host speaks another version of the protocol.',
    'Install again. If it fails the same way, install from the host’s settings to see what the daemon said.',
  ],
  'bad-token': ['The daemon on the host didn’t accept this Postbox’s token.', 'Install again, from here or from the host’s settings.'],
  busy: ['Another Postbox is using the host.', 'Take over the host in its settings, then install again.'],
  'no-node': [
    'Postbox’s host program needs Node 22 or later on the host, and didn’t find it.',
    'Install Node 22 or later there, or set its Node path in the host’s settings, then install again.',
  ],
  settings: ['Postbox can’t connect to the host with its settings.', 'Change them in the host’s settings, then install again.'],
  ended: ['The Postbox daemon on the host closed the connection during the install.', 'Install again.'],
  failed: [
    'The install failed on the host, or ssh failed on the way there.',
    'Install again. If it fails the same way, install from the host’s settings to see what ssh or the host said.',
  ],
  'host-renamed-busy': ['The host was renamed while a turn still used its old name.', 'Install again once that turn ends.'],
});

/** The kinds a failed install is kept by, for the tests. */
export const INSTALL_REFUSAL_KINDS = Object.freeze(Object.keys(SAID));

/**
 * A failed install as the reply keeps it: the kind hostRefusal set, with its sentences. Anything else (a TypeError, a
 * token this computer couldn’t write, a kind this table doesn’t know) can name a path here too, so the reply says only
 * that it failed, and the server’s log says why. @param {any} e
 */
export function refusalOf(e) {
  const kind = typeof e?.code === 'string' && Object.hasOwn(SAID, e.code) ? e.code : null;
  if (kind) {
    const [error, next] = SAID[/** @type {keyof typeof SAID} */ (kind)];
    return { kind, error, next };
  }
  console.error(`Postbox couldn’t install from a reply: ${e?.stack ?? e}`);
  return { kind: 'unknown', error: 'Postbox didn’t install there. The server’s log on this computer says why.', next: null };
}
