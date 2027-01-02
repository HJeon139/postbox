// Install this Postbox and reconnect, on a reply whose turn failed because this Postbox’s version isn’t on its host
// (#732; designs/architecture/remote-hosts.md, “Keeping a host up to date”). The page draws it and the server takes it
// by the same rule: the failure’s kind as the runtime recorded it on the reply (server/remote/turns-start.mjs), never
// the reply’s words, which are the agent’s data.

/** The action’s label, as the reply’s button says it. */
export const INSTALL_AND_RECONNECT = 'Install this Postbox and reconnect';

/**
 * Whether a reply offers it: an agent’s failed reply whose turn failed on its host as not installed, and that it hasn’t
 * installed from yet, since one reply installs once (its Retry sends it again after that). One that failed as
 * could-not-start or version doesn’t, since installing this version’s folder fixes neither.
 * @param {any} it  the reply, as stored
 */
export const offersInstall = (it) =>
  it?.kind === 'agent' &&
  it.status === 'failed' &&
  it.remote?.failure === 'not-installed' &&
  typeof it.remote.hostId === 'string' &&
  !it.remote.install?.installedAt;
