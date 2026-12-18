// Which places share a backend’s account (#2484; designs/architecture/adapters.md, “Quota: each backend’s usage, in the
// composer”). A host signed in to the same Claude or Codex account as this computer reports the same usage, and keyed by
// place it showed twice, as two bars with one figure; and when that account ran out, only the agents of the place
// whose turn was refused were marked out of quota.
//
// So, when a place reports its usage, Postbox asks the harness there which account it uses, at most every REFRESH_MS:
// here, by its own command (server/remote/host/harness-account.mjs, through its adapter); on a host, by `accounts`
// (server/remote/hosts-accounts.mjs). The answer is an HMAC keyed by a salt this runtime makes and keeps in memory, so
// it can be compared only within this run; it’s kept here in memory only. Places whose
// fingerprints match share one key: the others’ records in the state’s quota say `as` that key, and hold no figures,
// and shared/quota-key.mjs follows it. A place whose account turns out to differ, or names none, gets its own again.
// After a restart the records keep saying `as` until a place’s account is read again.

import { randomBytes } from 'node:crypto';
import { placeKeyOf, placeOfKey } from '../shared/quota-key.mjs';
import { recordQuotaOf } from './quota-usage.mjs';
import { ACCOUNT_COMMANDS } from './remote/host/harness-account.mjs';
import { askAccounts } from './remote/hosts-accounts.mjs';

/** How often a place’s account is read again, so one signed in to another account is heard. */
export const REFRESH_MS = 5 * 60_000;

/**
 * @typedef {{ backend: string, host: string | null, account: string | null }} Place
 * @typedef {(backend: string, host: string | null) => Promise<string | null | undefined>} Reader  undefined: it couldn’t be asked
 */

/**
 * Per runtime: each place’s account, as last read, when each was last asked, and the salt every read is keyed by.
 * @type {WeakMap<object, { places: Map<string, Place>, asked: Map<string, number>, salt: string }>}
 */
const known = new WeakMap();

/** @param {any} rt */
function mine(rt) {
  const got = known.get(rt) ?? { places: new Map(), asked: new Map(), salt: randomBytes(32).toString('hex') };
  known.set(rt, got);
  return got;
}

/**
 * Reads a place’s account: on this computer, by its real adapter’s readAccount (server/backends.mjs), which a fake one
 * has none of; on a host, by asking it. Null when it names none; undefined when it couldn’t be read here, or a host
 * couldn’t be asked or doesn’t read accounts yet. @param {any} rt @returns {Reader}
 */
const readerOf = (rt) => async (backend, host) => {
  const { salt } = mine(rt);
  if (host) return (await askAccounts(rt.hosts, host, salt)).get(backend);
  const adapters = rt.adapters;
  return adapters?.names?.().includes(backend) ? adapters.get(backend).readAccount?.(salt) : undefined;
};

/**
 * The persona’s place reported its usage: reads which account it uses, unless that was asked under REFRESH_MS ago, and
 * shares keys by it. Resolves once that’s done; never rejects. @param {any} rt @param {any} persona
 * @param {{ now?: number, read?: Reader }} [o]
 */
export async function checkAccount(rt, persona, { now = Date.now(), read = readerOf(rt) } = {}) {
  const backend = persona?.backend;
  if (!Object.hasOwn(ACCOUNT_COMMANDS, backend)) return;
  const key = placeKeyOf(persona);
  const { asked } = mine(rt);
  if (now - (asked.get(key) ?? -Infinity) < REFRESH_MS) return;
  asked.set(key, now);
  const { host } = placeOfKey(key);
  try {
    // Not heard isn’t another account: what the place shares stays as it was.
    const account = await read(backend, host);
    // A read ends on its own time, a timer’s too: while the store can’t be written, it writes nothing (#598’s rule).
    if (account !== undefined && rt.store.writable !== false) learnAccount(rt, key, account);
  } catch (e) {
    console.error(`Postbox couldn’t read which account ${backend} uses there; its quota keeps a bar of its own:`, e);
  }
}

/**
 * A place’s account, as read: kept, and every place of its backend whose account is known shares or leaves a key by it.
 * @param {any} rt @param {string} key  the place’s key @param {string | null} account
 */
export function learnAccount(rt, key, account) {
  const { places } = mine(rt);
  const { backend, host } = placeOfKey(key);
  places.set(key, { backend, host, account });
  const same = [...places].filter(([, p]) => p.backend === backend);
  for (const [k, p] of same) {
    const group = p.account ? same.filter(([, o]) => o.account === p.account).map(([o]) => o) : [k];
    const was = rt.s.quota?.[k]?.as ?? null;
    const as = sharesWith(rt, k, group, was, places);
    if (as !== was) setAs(rt, k, as);
  }
}

/**
 * The key a place shares, or null for its own: its group’s, when others share its account. Alone, a record that says
 * `as` a place whose account isn’t known yet keeps saying it: after a restart, the first of two places read would
 * otherwise draw two bars until the second is read.
 * @param {any} rt @param {string} key @param {string[]} group @param {string | null} was @param {Map<string, Place>} places
 */
function sharesWith(rt, key, group, was, places) {
  if (group.length > 1) {
    const as = shared(rt, group);
    return as === key ? null : as;
  }
  return was && !places.has(was) ? was : null;
}

/**
 * The key places with one account share: one the others already use, else this computer’s, else one with figures,
 * else the first by name. @param {any} rt @param {string[]} group
 */
function shared(rt, group) {
  const quotas = rt.s.quota ?? {};
  const sorted = [...group].sort();
  return (
    sorted.find((k) => group.some((o) => quotas[o]?.as === k)) ??
    sorted.find((k) => !placeOfKey(k).host) ??
    sorted.find((k) => Array.isArray(quotas[k]?.windows)) ??
    sorted[0]
  );
}

/**
 * Points a place’s record at the key it shares, carrying its figures there if they’re newer, or, with none, removes it,
 * so it reports under its own key again. @param {any} rt @param {string} key @param {string | null} as
 */
function setAs(rt, key, as) {
  const { backend, host } = placeOfKey(key);
  const rec = rt.s.quota?.[key];
  if (!as) {
    if (rec) rt.store.emit('remove', { kind: 'quota', id: key });
    return;
  }
  const there = rt.s.quota?.[as];
  if (Array.isArray(rec?.windows) && !(there?.seenAt >= rec.seenAt)) recordQuotaOf(rt, { id: as, ...placeOfKey(as) }, rec, rec.seenAt);
  rt.store.emit('quota', { id: key, backend, host, as, seenAt: Date.now() });
}
