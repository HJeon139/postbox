// A turn its backend refused for quota (#442; designs/architecture/adapters.md, “Quota: each backend’s usage, in the
// composer”): the session stays failed and records `quota`, with no needs-you, since the person can’t act on it before
// the reset. One on a host marks only that host’s agents, since a host’s word about its account isn’t this computer’s
// to trust (holdsFor).

import { BACKEND_NAMES } from '../shared/agent-facts.mjs';
import { placeKeyOf, placeOfKey, quotaKeyOf } from '../shared/quota-key.mjs';
import { goAgain } from './quota-again.mjs';
import { tellBack } from './quota-teammates.mjs';

/** Whose quota a persona’s turns use (shared/quota-key.mjs), as the quotas say now. @param {any} rt @param {any} persona */
const keyOf = (rt, persona) => quotaKeyOf(persona, rt.s.quota);

/**
 * Whose quota a session’s turns use (keyOf), from its persona as written: a move held behind a commit counts at once.
 * @param {any} rt @param {any} se @returns {string}
 */
const quotaKey = (rt, se) => keyOf(rt, rt.store.pending.persona(se.personaId));

/**
 * The sessions whose turns use one quota, as written, behind a held commit too, since their marks decide writes.
 * @param {any} rt @param {string} key @returns {any[]}
 */
const sessionsOn = (rt, key) => Object.values(rt.store.pending.sessions()).filter((se) => !se.retiredFork && quotaKey(rt, se) === key);

/** The place a session’s turns run (shared/quota-key.mjs), from its persona as written. @param {any} rt @param {any} se */
const placeOf = (rt, se) => placeKeyOf(rt.store.pending.persona(se.personaId));

/**
 * Whether a mark made by a refusal on one place holds for agents on another: this computer’s own harness speaks for
 * every place on its account; a host’s only for its own agents. A host says which account it uses, and one that said
 * this computer’s wrongly would otherwise stop this computer’s agents until a time it named (#2484). A mark records the
 * place that made it (`from`), so a persona that moves onto the key takes only one that holds for it (quotaMoved).
 * @param {string} from  the refused place @param {string} to  the agent’s place
 */
const holdsFor = (from, to) => !placeOfKey(from).host || from === to;

/** What the notice calls a quota: its backend, and its host by name: the place that was refused. @param {string} place */
function quotaName(rt, place) {
  const { backend, host } = placeOfKey(place);
  const name = BACKEND_NAMES[backend] ?? backend;
  return host ? `${name} on ${rt.s.hosts[host]?.name ?? 'its host'}` : name;
}

/**
 * When a quota its harness didn’t date resets, by the usage it last reported (quota-usage.mjs): the latest reset among
 * the windows used up, null when one of those doesn’t say. With none at 100%, as Codex’s figures can be when it refuses
 * (#2825), the most-used window’s reset if still ahead: too early is refused again and waits longer (nextTry), and a
 * less-used window’s, days off, too late. @param {any} rt @param {string} key @param {number} now
 * @returns {number | null}
 */
function resetOf(rt, key, now) {
  const windows = rt.s.quota?.[key]?.windows ?? [];
  const full = windows.filter((/** @type {any} */ w) => w.used >= 1 && (!w.resetsAt || w.resetsAt > now));
  if (full.length) return full.every((/** @type {any} */ w) => w.resetsAt) ? Math.max(...full.map((/** @type {any} */ w) => w.resetsAt)) : null;
  const [most] = [...windows].sort((/** @type {any} */ a, /** @type {any} */ b) => b.used - a.used);
  return most?.resetsAt > now ? most.resetsAt : null;
}

/**
 * The latest reset still ahead that the agents on a quota are marked out until, by marks that hold for the refused place
 * (holdsFor): a refusal with no time never replaces it (#2825), or the wake it armed would find them out for good.
 * @param {any} rt @param {string} key @param {string} place  the refused place @param {number} now @returns {number | null}
 */
function heldUntil(rt, key, place, now) {
  const marks = sessionsOn(rt, key)
    .map((se) => se.quota && holdsFor(se.quota.from ?? placeOf(rt, se), place) && se.quota.until)
    .filter((until) => until > now);
  return marks.length ? Math.max(...marks) : null;
}

/**
 * When an undated refusal waits for: the later of the usage’s reset and a mark’s still ahead, or the one there is.
 * @param {any} rt @param {string} key @param {string} place @param {number} now @returns {number | null}
 */
function undated(rt, key, place, now) {
  const times = [resetOf(rt, key, now), heldUntil(rt, key, place, now)].filter((t) => t !== null);
  return times.length ? Math.max(...times) : null;
}

/** The shortest wait before a quota that was refused again after its reset is tried, doubled at each try, and the longest. */
const AGAIN_MS = 60_000;
const AGAIN_MAX_MS = 60 * 60_000;

/**
 * When to try next: at the reset, as the harness or its usage says. One refused again once its reset had passed was told
 * a wrong time, by a clock that differs or an old report, so it waits longer at each try: not at once, over and over, and
 * never not at all (#2344). @param {any} was  the session’s mark until now @param {number | null} until
 * @param {number} now @returns {{ until: number | null, tries?: number }}
 */
function nextTry(was, until, now) {
  const passed = Boolean(was?.until) && was.until <= now;
  const tries = passed ? (was.tries ?? 0) + 1 : (was?.tries ?? 0);
  if (!tries && (until === null || until > now)) return { until };
  const least = now + Math.min(AGAIN_MAX_MS, AGAIN_MS * 2 ** Math.max(0, tries - 1));
  return { until: Math.max(until ?? 0, least), tries };
}

/**
 * The session ran out of quota: every agent on that quota is out of it, the notice for the quota, once, and a
 * wake at the reset. Returns the session’s `quota`, which its own failure records. @param {any} rt @param {any} se
 * @param {number | null} said  when the quota resets, in epoch ms, if the harness said @param {string} threadId
 */
export function outOfQuota(rt, se, said, threadId) {
  const key = quotaKey(rt, se);
  const from = placeOf(rt, se);
  const now = Date.now();
  const quota = { ...nextTry(rt.store.pending.session(se.id)?.quota, said ?? undated(rt, key, from, now), now), from };
  const { until } = quota;
  for (const other of sessionsOn(rt, key)) if (other.id !== se.id && holdsFor(from, placeOf(rt, other))) rt.sessions.update(other.id, { quota });
  // Noticed per place: a host’s run-out names the host, and this computer’s own, right after, is noticed too.
  const noticed = rt.turnService.quotaNoticed;
  if (!noticed.has(from)) {
    noticed.add(from);
    const name = quotaName(rt, from);
    const text = until
      ? `Its agents go on by themselves at ${new Date(until).toLocaleString('en-US', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}, or when you send them a message.`
      : `${name} didn’t say when it resets, so Postbox doesn’t know when. Its agents go on once one of them can work again, or try when you send them a message.`;
    rt.threads.notify('info', se, `${name} is out of quota`, text, threadId);
  }
  armReset(rt, key, until);
  return quota;
}

/**
 * At the reset, the agents on that quota are woken, so a scheduled wake that waited for it can start. Kept in rt.watchdogs,
 * so close() clears it (server/runtime-close.mjs); a restart arms it again from the sessions (armQuotaResets).
 * @param {any} rt @param {string} key  whose quota (quotaKey) @param {number | null} until
 * @param {number} [now]  the clock, read once: the early timer’s re-arm passes the time it read (#1453)
 */
function armReset(rt, key, until, now = Date.now()) {
  if (!until || until <= now) return;
  // setTimeout fires at once past its 32-bit limit, about 24 days, so a later reset fires early, and arms again for
  // the rest, as an early fire does.
  const timer = setTimeout(
    () => {
      rt.watchdogs.delete(timer);
      // A timer can fire before Date.now() reaches the time it was set for, and an agent still out then isn’t woken,
      // with nothing to wake it after (#1453): it arms again for the rest, from the same reading of the clock, so a
      // millisecond ticking between two reads can’t drop it.
      const at = Date.now();
      if (at < until) return armReset(rt, key, until, at);
      for (const se of sessionsOn(rt, key)) void goAgain(rt, se.id);
    },
    Math.min(until - now, 2 ** 31 - 1),
  );
  timer.unref?.();
  rt.watchdogs.add(timer);
}

/** After a restart: a wake at each reset the sessions still wait for, and now for one that passed meanwhile. @param {any} rt */
export function armQuotaResets(rt) {
  const resets = new Map();
  for (const se of Object.values(rt.s.sessions)) {
    const until = se.quota?.until;
    if (until && until > Date.now()) resets.set(`${quotaKey(rt, se)} ${until}`, [quotaKey(rt, se), until]);
    else if (se.quotaCut?.length) void goAgain(rt, se.id);
  }
  for (const [key, until] of resets.values()) armReset(rt, key, until);
}

/**
 * A turn on the session’s quota ended well: the quota is back, so the agents on it are no longer out of it, and
 * its next run-out notifies again. @param {any} rt @param {any} se
 */
export function quotaBack(rt, se) {
  const key = quotaKey(rt, se);
  // Every place on the quota: its next run-out notifies again.
  for (const place of rt.turnService.quotaNoticed) if ((rt.s.quota?.[place]?.as ?? place) === key) rt.turnService.quotaNoticed.delete(place);
  for (const other of sessionsOn(rt, key))
    if (other.quota) {
      tellBack(rt, other);
      rt.sessions.update(other.id, { quota: null });
      // Once the turn that showed it has settled: it may be this agent’s own.
      queueMicrotask(() => void goAgain(rt, other.id));
    }
}

/**
 * A persona moved to another place on the same account, from a host to this computer say: its quota is the same, but a
 * mark a host’s refusal made holds only on that host (holdsFor), so its agents drop one that doesn’t hold where they
 * are now, and may start what waited. A mark from before marks said where they came from was made where it was.
 * @param {any} rt @param {any} persona  as written @param {any} was  before the change
 */
function keepHolding(rt, persona, was) {
  const place = placeKeyOf(persona);
  if (place === placeKeyOf(was)) return;
  for (const se of Object.values(rt.store.pending.sessions()))
    if (se.personaId === persona.id && !se.retiredFork && se.quota && !holdsFor(se.quota.from ?? placeKeyOf(was), place)) {
      tellBack(rt, se);
      rt.sessions.update(se.id, { quota: null });
      void goAgain(rt, se.id);
    }
}

/**
 * A persona moved to another backend or computer: its agents’ turns use that quota now, so they leave the old one’s
 * mark and take the new one’s, if it’s out; one no longer out may start what waited. On persona.updated.
 * @param {any} rt @param {any} persona  as written @param {any} was  before the change
 */
export function quotaMoved(rt, persona, was) {
  const key = keyOf(rt, persona);
  if (key === keyOf(rt, was)) return keepHolding(rt, persona, was);
  const mine = (/** @type {any} */ se) => se.personaId === persona.id;
  // Only a mark that holds for this persona’s place: a host’s refusal doesn’t stop an agent that moves here (holdsFor).
  // One from before marks said where they came from was made on the place of the agent holding it.
  const holds = (/** @type {any} */ se) => holdsFor(se.quota.from ?? placeOf(rt, se), placeKeyOf(persona));
  const there = sessionsOn(rt, key).find((se) => !mine(se) && se.quota && holds(se))?.quota ?? null;
  for (const se of Object.values(rt.store.pending.sessions()))
    if (mine(se) && !se.retiredFork && (se.quota || there)) {
      if (!there) tellBack(rt, se);
      rt.sessions.update(se.id, { quota: there });
      if (!there) void goAgain(rt, se.id);
    }
}
