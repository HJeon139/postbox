// Postbox’s `accounts` (shared/remote-protocol-accounts.mjs, #2484): which account each harness this host has is signed
// in to, as a fingerprint, asked of its own CLI and answered `accounted`. Postbox asks as a turn starts here, so a host
// signed in to the same account as this computer shares its quota bar.

import { ACCOUNT_KEEP_MS } from '../../../shared/remote-protocol-accounts.mjs';
import { turnEnv } from './daemon-login.mjs';
import { send } from './daemon-reply.mjs';
import { ACCOUNT_COMMANDS, readAccount } from './harness-account.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */

/** Each daemon’s answers, per harness program, and when (mono). @type {WeakMap<Daemon, Map<string, { at: number, answer: Promise<string | null> }>>} */
const kept = new WeakMap();

/**
 * `accounts`: reads each harness the last hello found that names its account, at once, keyed by the ask’s salt, and
 * answers `accounted`. Not awaited, so the connection’s other messages, a turn’s start among them, go on while they run.
 * @param {Daemon} d @param {Conn} c @param {{ salt: string }} m
 */
export function accounts(d, c, m) {
  const found = (d.programs?.harnesses ?? []).filter((h) => h.path && Object.hasOwn(ACCOUNT_COMMANDS, h.name));
  void Promise.all(found.map(async (h) => ({ name: h.name, account: await keptOrRead(d, h.name, /** @type {string} */ (h.path), m.salt) }))).then((harnesses) =>
    send(c, 'accounted', { harnesses }),
  );
}

/**
 * The harness’s account, from an answer kept for this program less than ACCOUNT_KEEP_MS ago (or still under way), or
 * from a new read, run in the home folder with a turn’s environment, and stopped with the daemon (d.checking).
 * @param {Daemon} d @param {string} name @param {string} path @param {string} salt @returns {Promise<string | null>}
 */
function keptOrRead(d, name, path, salt) {
  const mine = kept.get(d) ?? new Map();
  kept.set(d, mine);
  const key = `${name}\n${path}\n${salt}`;
  const hit = mine.get(key);
  if (hit && d.mono() - hit.at < ACCOUNT_KEEP_MS) return hit.answer;
  const run = {
    spawn: d.spawn,
    env: { ...d.env, ...turnEnv(d, {}) },
    cwd: d.home,
    setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => d.timers.setTimeout(fn, ms),
    clearTimeout: (/** @type {any} */ t) => d.timers.clearTimeout(t),
    track: d.checking,
  };
  const answer = readAccount(name, path, run, salt);
  mine.set(key, { at: d.mono(), answer });
  return answer;
}
