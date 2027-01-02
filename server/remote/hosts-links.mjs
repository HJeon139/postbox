// The host manager’s links (designs/architecture/remote-hosts.md, “The SSH connection” and “Keeping a host up to date”):
// one per host, made on first use, kept connected while needed and idled once it isn’t, and replaced after a rename
// once nothing needs the old one. Each function takes the manager’s state first (hosts-status.mjs’s Manager).

import { hostOf, instanceOf, tokenOf, update } from './hosts-status.mjs';
import { createHostLink } from './link.mjs';
import { failure as sshFailure } from './ssh.mjs';
import { installFailure, keptFailure } from './start-failure.mjs';
import { WITHDRAWN } from './update-withdrawn.mjs';

/** How long a connected host that nothing needs keeps its session, so back-to-back turns share one. */
export const IDLE_GRACE_MS = 2 * 60 * 1000;

/**
 * @typedef {import('./hosts-status.mjs').Manager} Manager
 * @typedef {import('./hosts-status.mjs').Entry} Entry
 * @typedef {import('./hosts-status.mjs').Host} Host
 * @typedef {import('./hosts-status.mjs').HostLink} HostLink
 */

/** Whether the host is needed: a reason, or a listener for its messages other than this module’s. @param {Manager} m @param {string} id */
export function isNeeded(m, id) {
  if (m.reasons.get(id)?.size) return true;
  const e = m.links.get(id);
  return Boolean(e && e.link.listenerCount('message') > 1);
}

/**
 * Closes an idle host’s session after the grace period, or keeps a needed one connected. A renamed host’s old link
 * goes at once, once nothing needs it.
 * @param {Manager} m @param {string} id
 */
export function reconsider(m, id) {
  const e = m.links.get(id);
  if (!e) return;
  if (dropRenamed(m, id)) return;
  if (isNeeded(m, id)) {
    if (e.idleTimer) m.clearTimer(e.idleTimer);
    e.idleTimer = null;
    e.link.need();
    return;
  }
  if (!e.link.connected || e.idleTimer) return;
  e.idleTimer = m.setTimer(() => {
    e.idleTimer = null;
    if (m.links.get(id) === e && !isNeeded(m, id)) e.link.idle();
  }, IDLE_GRACE_MS);
}

/**
 * @param {Manager} m @param {string} id @param {Host} host @param {string} token
 * @param {string | null} instance  this Postbox’s name for its hosts’ daemons (instanceOf) @returns {Entry}
 */
function makeLink(m, id, host, token, instance) {
  /** @type {Entry} */
  const e = { link: /** @type {any} */ (null), name: host.name, token, idleTimer: null, sent: null, session: null };
  e.link = createHostLink({
    host: {
      name: host.name,
      // Read as each session opens, so its hello carries the host’s settings then.
      get settings() {
        const settings = (m.getHost(id) ?? host).settings;
        e.sent = settings.signInCheck ?? null;
        return settings;
      },
    },
    version: m.version,
    token,
    ...(instance ? { instance } : {}),
    needed: () => !m.closed && m.links.get(id) === e && isNeeded(m, id),
    ...(m.spawn ? { spawn: m.spawn } : {}),
    setTimer: m.setTimer,
    clearTimer: m.clearTimer,
    ...(m.delay ? { delay: m.delay } : {}),
  });
  follow(m, id, e);
  m.links.set(id, e);
  return e;
}

/** Keeps the host’s status and need up to date with its link. @param {Manager} m @param {string} id @param {Entry} e */
function follow(m, id, e) {
  const l = e.link;
  // First of the link’s failure listeners, so an install the failure starts is in m.updating before any caller hears it.
  l.on('failure', (/** @type {any} */ f) => m.onFailure(id, f));
  const heardNow = () => {
    m.heard.set(id, m.now());
    update(m, id);
  };
  l.on('message', heardNow);
  l.on('connected', () => {
    e.session = e.sent;
    heardNow();
    reconsider(m, id);
  });
  // 'open' is followed at once by 'connected', which says it with the new welcome, and each 'failure' by the
  // 'state' it leads to, so neither is a status of its own.
  l.on('state', (/** @type {string} */ s) => s !== 'open' && update(m, id));
  l.on('error', () => update(m, id));
  // A turn’s child starts or stops listening: it may need the host, or have been the last that did.
  l.on('newListener', (ev) => ev === 'message' && queueMicrotask(() => reconsider(m, id)));
  l.on('removeListener', (ev) => ev === 'message' && queueMicrotask(() => reconsider(m, id)));
}

/** Closes a host’s link and forgets it; the next link() makes another. @param {Manager} m @param {string} id */
export function dropLink(m, id) {
  const e = m.links.get(id);
  if (!e) return;
  m.links.delete(id);
  if (e.idleTimer) m.clearTimer(e.idleTimer);
  e.link.close();
}

/**
 * Whether the host was renamed since its link was made, so the link dials the old destination.
 * @param {Manager} m @param {string} id
 */
export function isRenamed(m, id) {
  const e = m.links.get(id);
  const h = m.getHost(id);
  return Boolean(e && h && e.name !== h.name);
}

/** Closes a renamed host’s old link if nothing needs it. Returns whether it did. @param {Manager} m @param {string} id */
export function dropRenamed(m, id) {
  if (!isRenamed(m, id) || isNeeded(m, id)) return false;
  dropLink(m, id);
  update(m, id);
  return true;
}

/** @param {Manager} m @param {string} id @returns {HostLink} */
export function linkOf(m, id) {
  if (m.closed) throw Object.assign(new Error('Postbox has closed its host connections.'), { code: 'closed' });
  const host = hostOf(m, id);
  dropRenamed(m, id);
  const e = m.links.get(id);
  if (e && e.name !== host.name) {
    // Something still needs the old destination (a turn running there): nothing new starts on that machine.
    throw Object.assign(new Error(`This host was renamed ${host.name}, but Postbox is still using ${e.name} for it. Try again once its turns there end.`), {
      code: 'host-renamed-busy',
    });
  }
  if (e) return e.link;
  const token = kept(host, () => tokenOf(m, id));
  if (!token) {
    const f = sshFailure('not-installed', host.name, { why: 'This Postbox has no token for it, so it hasn’t installed it there.' });
    throw Object.assign(f, { code: 'not-installed' });
  }
  const instance = kept(host, () => instanceOf(m));
  const made = makeLink(m, id, host, token, instance).link;
  update(m, id);
  return made;
}

/**
 * What this Postbox keeps for the host on this computer, read or made: Node’s failure to do either names a path here,
 * so it goes on in Postbox’s words (#732). @template T @param {Host} host @param {() => T} read @returns {T}
 */
function kept(host, read) {
  try {
    return read();
  } catch (e) {
    throw keptFailure(e, host.name);
  }
}

/** Until the link has no session, if it has one. @param {HostLink} l */
export const disconnected = (l) =>
  new Promise((resolve) => {
    if (!l.connected) return resolve(undefined);
    const on = () => {
      if (l.connected) return;
      l.off('state', on);
      resolve(undefined);
    };
    l.on('state', on);
  });

/** Counts one more need for that reason, and nothing else. @param {Manager} m @param {string} id @param {unknown} why */
function count(m, id, why) {
  const r = m.reasons.get(id) ?? new Map();
  r.set(why, (r.get(why) ?? 0) + 1);
  m.reasons.set(id, r);
}

/** @param {Manager} m @param {string} id @param {unknown} why */
export function need(m, id, why) {
  count(m, id, why);
  try {
    linkOf(m, id);
  } catch (e) {
    // A host not installed, or gone, is needed all the same; it connects once it can. One renamed while its old
    // link is needed keeps that link connected for what runs there; link() refuses anything new.
    if (e.code !== 'not-installed' && e.code !== 'no-host' && e.code !== 'host-renamed-busy') throw e;
  }
  reconsider(m, id);
}

/** @param {Manager} m @param {string} id @param {unknown} why */
export function release(m, id, why) {
  const r = m.reasons.get(id);
  const n = r?.get(why);
  if (!r || !n) return;
  if (n > 1) r.set(why, n - 1);
  else r.delete(why);
  if (!r.size) m.reasons.delete(id);
  reconsider(m, id);
}

/**
 * The host’s welcome, connecting first if need be. A failure while an install of this Postbox runs there (m.updating,
 * hosts-update.mjs) waits for that install, then tries once more from the top; an install that fails throws its own
 * failure, with its next step, unless it was busy (#464-b2b; designs/architecture/remote-hosts.md, “Keeping a host up to date”).
 * Removing Postbox from the host waits for the install before it gets here (removeFromHost). signal: the caller’s
 * Stop, which ends its wait at once, with signal.reason; the install goes on.
 * @param {Manager} m @param {string} id @param {{ signal?: AbortSignal }} [o]
 * @returns {Promise<any>}
 */
export async function ensureWelcome(m, id, { signal } = {}) {
  const l = linkOf(m, id);
  if (l.connected) return l.welcome;
  try {
    return await attempt(m, id, l, { afterInstall: false });
  } catch (failure) {
    const install = m.updating.get(id);
    if (!install) throw failure;
    const outcome = await untilAborted(install.done, signal);
    // An install the consent withdrew before it started ran nothing: the caller gets the host’s own failure.
    if (!outcome.ok && outcome.failure?.message === WITHDRAWN) throw failure;
    // Node’s words for a failure on this computer’s side name a path here, and the caller passes them on (#732).
    if (!outcome.ok && !busyInstall(outcome.failure)) throw installFailure(outcome.failure, m.getHost(id)?.name ?? 'the host');
    return await welcomeAfterInstall(m, id);
  }
}

/**
 * The install’s outcome, or signal.reason as soon as the signal fires, whichever comes first. The listener goes either
 * way. @param {Promise<any>} done @param {AbortSignal} [signal] @returns {Promise<any>}
 */
function untilAborted(done, signal) {
  if (!signal) return done;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    done.then(resolve).finally(() => signal.removeEventListener('abort', stop));
  });
}

/**
 * An install that found another of this version running or starting there (exit 75, install.mjs’s exit codes): the
 * host connects once more by itself after it (hosts-update.mjs, afterBusy), since that one may be this Postbox’s.
 * @param {any} failure
 */
const busyInstall = (failure) => failure?.detail?.code === 75;

/**
 * Once more from the top, after an install, and never waiting for another: the link again, since the install may
 * have replaced it, and a welcome that arrived meanwhile.
 * @param {Manager} m @param {string} id @returns {Promise<any>}
 */
async function welcomeAfterInstall(m, id) {
  const l = linkOf(m, id);
  if (l.connected) return l.welcome;
  return await attempt(m, id, l, { afterInstall: true });
}

/**
 * One attempt of the link, needed until it settles. A stopped link throws its failure, except after an install: the
 * install’s own connect may have failed already, so it’s retried here.
 * @param {Manager} m @param {string} id @param {HostLink} l @param {{ afterInstall: boolean }} o @returns {Promise<any>}
 */
async function attempt(m, id, l, { afterInstall }) {
  if (l.state === 'stopped' && !afterInstall) throw l.failure;
  const why = Symbol('welcome');
  need(m, id, why);
  try {
    const welcome = nextWelcome(l);
    start(l);
    return await welcome;
  } finally {
    release(m, id, why);
  }
}

/** Starts the link’s next attempt now: after its backoff, from a stop, or from idle. @param {HostLink} l */
function start(l) {
  if (l.state === 'waiting') l.wake();
  else if (l.state === 'stopped') l.retry();
  else l.need();
}

/**
 * The person asked to connect (Install, Retry, Reconnect): the host connects now, whatever stopped it and though
 * nothing needs it, for one welcome at least, so its card shows what the daemon found there; then it idles after the
 * grace period, as any host nothing needs. takeover: that session replaces the other Postbox connected to it (busy).
 * Rejects as link() throws, or with the attempt’s SshFailure; a sign-in or a host key stops it again, until the
 * person asks again.
 * @param {Manager} m @param {string} id @param {{ takeover?: boolean }} [o] @returns {Promise<any>}
 */
export async function connectNow(m, id, { takeover = false } = {}) {
  const l = linkOf(m, id);
  if (l.connected) return l.welcome;
  const why = Symbol('asked');
  // Needed for this attempt, so the link’s retry() goes ahead; counted, not need()ed, so the attempt that opens is
  // retry()’s, with its takeover.
  count(m, id, why);
  try {
    const welcome = nextWelcome(l);
    l.retry({ takeover });
    return await welcome;
  } finally {
    release(m, id, why);
  }
}

/** The link’s next welcome, or the failure of its next attempt. @param {HostLink} l @returns {Promise<any>} */
const nextWelcome = (l) =>
  new Promise((resolve, reject) => {
    const off = () => {
      l.off('connected', onConnected);
      l.off('failure', onFailure);
      l.off('error', onFailure);
    };
    const onConnected = (/** @type {any} */ w) => {
      off();
      resolve(w);
    };
    const onFailure = (/** @type {any} */ f) => {
      off();
      reject(f);
    };
    l.on('connected', onConnected);
    l.on('failure', onFailure);
    l.on('error', onFailure);
  });
