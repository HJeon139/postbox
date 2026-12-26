// What an agent hears before it starts a temporary one on a harness whose quota is nearly used up (the owner, 16 December
// 2026; designs/architecture/child-sessions.md, “What it may do”). Agents can’t see quotas, and five helpers were at work
// on Codex at 98% of its 5 hours. It hears the figures once, and the agent decides: calling again starts it.
//
// The figures are those of the composer’s quota line (quota-usage.mjs), and only where they can be trusted: none that’s
// old, or past its reset, or of another model’s own limit.

import { quotaKeyOf } from '../shared/quota-key.mjs';
import { cantRunOn, HARNESSES, harnessName } from './child-harness.mjs';

/** The share of a window from which its harness is nearly out, when it’s also past its pace (#2815). */
const NEARLY = 0.9;
/** The share of a window a steady pace uses by its reset: about all of it, with a little to spare (#2815). */
const TARGET = 0.99;
const MIN = 60_000;
/** A figure is trusted for this long, as the composer’s line shows one without its age. */
const FRESH_MS = 60 * MIN;
/** Calls for other tasks this soon after the figures, in the same turn, were made with the first, before its agent read them. */
const TOGETHER_MS = 5_000;

/** @typedef {{ name: string, used: number, resetsAt: number | null, limit?: string, seenAt?: number }} Window */
/** @typedef {{ key: string, resetsAt: number, at: number, turnId: string, tasks: Set<string> }} Told  the figures an agent heard, and the tasks it heard them for */

/** What each agent’s session was told. A restart forgets, and it’s told once more. @type {WeakMap<object, Map<string, Told[]>>} */
const told = new WeakMap();

const near = (/** @type {number | null} */ a, /** @type {number | null} */ b, /** @type {number} */ ms) => Math.abs((a ?? 0) - (b ?? 0)) <= ms;

/** A quota’s windows of its own limit, by name. @param {any} quota @returns {Window[]} */
const windowsOf = (quota) => (Array.isArray(quota?.windows) ? quota.windows : []).filter((/** @type {Window} */ w) => !w.limit && /^\d+ (?:h|d)$/.test(w.name));

/** A quota’s windows whose figures hold now, for what an agent is told. @param {any} quota @param {number} now @returns {Window[]} */
const holding = (quota, now) => windowsOf(quota).filter((w) => (!w.resetsAt || w.resetsAt > now) && now - (w.seenAt ?? quota.seenAt) <= FRESH_MS);

/** A window’s length from its name: 5 h, 7 d. @param {string} name */
const lengthOf = (name) => Number.parseInt(name, 10) * (name.endsWith('d') ? 24 : 1) * 60 * MIN;

/**
 * A quota’s windows as pace reads them (#2815). Postbox reads usage only as a harness runs, so the idle one, the one to
 * use, has old figures: one from the current window is still a floor, at any age, and one from before its reset means a
 * new window, hardly used. @param {any} quota @param {number} now @returns {Window[]}
 */
const current = (quota, now) =>
  windowsOf(quota).flatMap((w) => {
    if (!w.resetsAt) return [];
    if (w.resetsAt > now) return [w];
    const len = lengthOf(w.name);
    return [{ ...w, used: 0, resetsAt: w.resetsAt + Math.ceil((now - w.resetsAt + 1) / len) * len }];
  });

/**
 * The windows of a harness’s quota where an agent runs, as `read` reads each record: by default, those whose figures
 * hold now. The same sign-in on this computer and on a host shares one record once Postbox has read their accounts
 * (quota-accounts.mjs, #2484); until then, a window of theirs that resets at the same minute says they’re one.
 * @param {any} rt @param {string} backend @param {any} parent @param {number} now
 * @param {(quota: any, now: number) => Window[]} [read] @returns {Window[]}
 */
function trusted(rt, backend, parent, now, read = holding) {
  const quotas = rt.s.quota ?? {};
  const key = quotaKeyOf({ backend, remote: parent.remote }, rt.s.quota);
  const own = read(quotas[key], now);
  const others = Object.values(quotas).flatMap((/** @type {any} */ q) => (q.backend === backend && q.id !== key ? read(q, now) : []));
  // Read whatever the age of its own figures: its reset is the same however much has been used since.
  const mine = /** @type {Window[]} */ ([...(quotas[key]?.windows ?? []), ...own]);
  const shared = others.filter((w) => w.resetsAt && mine.some((m) => m.name === w.name && m.resetsAt && near(m.resetsAt, w.resetsAt, MIN)));
  return [...own, ...shared];
}

/** The most-used window of a harness’s quota where an agent runs, or null. @param {any} rt @param {string} backend @param {any} parent @param {number} now */
const mostUsed = (rt, backend, parent, now) =>
  trusted(rt, backend, parent, now).reduce((/** @type {Window | null} */ a, w) => (!a || w.used > a.used ? w : a), null);

/** “5 hours” for “5 h”. @param {string} name */
export const windowWords = (name) => name.replace(/h$/, 'hours').replace(/d$/, 'days');

/** “21:57”, with its day once that’s a day or more away. @param {number} at @param {number} now */
const clock = (at, now) =>
  new Date(at)
    .toLocaleString('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(at - now >= 24 * 60 * MIN ? { weekday: 'short' } : {}) })
    .replace(',', '');

/** @param {string} backend @param {Window} w @param {number} now */
const figure = (backend, w, now) => {
  const back = w.used >= NEARLY && w.resetsAt ? `, back at ${clock(w.resetsAt, now)}` : '';
  return `${harnessName(backend)} has used ${Math.round(w.used * 100)}% of its ${windowWords(w.name)}${back}.`;
};

/** The share of a window a steady pace to TARGET at its reset would have used by now. @param {Window} w @param {number} now */
const dueOf = (w, now) => (w.resetsAt ? TARGET * Math.min(1, Math.max(0, 1 - (w.resetsAt - now) / lengthOf(w.name))) : 0);

/**
 * Whether a window is nearly used up: at TARGET, or past NEARLY and past its pace, so a harness near its reset with some
 * left is used rather than wasted (#2815; the owner: “Ideally, we use 99% until reset hits”). @param {Window} w @param {number} now
 */
const full = (w, now) => w.used >= TARGET || (w.used >= NEARLY && w.used > dueOf(w, now));

/** The most-used window of a harness’s quota that’s nearly used up, or null. @param {any} rt @param {string} backend @param {any} parent @param {number} now */
const fullest = (rt, backend, parent, now) =>
  trusted(rt, backend, parent, now)
    .filter((w) => full(w, now))
    .reduce((/** @type {Window | null} */ a, w) => (!a || w.used > a.used ? w : a), null);

/**
 * Whether a harness’s quota where an agent runs is nearly used up, as quotaFirst reads it: the picker offers no other
 * harness that is (child-pick.mjs). @param {any} rt @param {string} backend @param {any} parent @param {number} now
 */
export const nearlyUsed = (rt, backend, parent, now) => fullest(rt, backend, parent, now) !== null;

/** How far past its pace a harness may be before it’s ahead: a little use just after a reset is a large share of no time. */
const SLACK = 0.05;

/**
 * @typedef {{ window: Window, due: number, lead: number, ahead: boolean }} Pace  due: the share a steady pace to TARGET
 *   at the reset would have used by now; lead: how far the share used is past it, below 0 when behind
 */

/**
 * A harness’s pace where an agent runs (#2815; the owner, 26 December 2026: “Ideally, we use 99% until reset hits”):
 * its longest window’s share used against a steady line to TARGET at its reset, its figures read at any age (`current`).
 * A shorter window nearly used up puts it ahead until that resets, since a helper there would stop. Null with no
 * figure: neither ahead nor behind.
 * @param {any} rt @param {string} backend @param {any} parent @param {number} now @returns {Pace | null}
 */
export function paceOf(rt, backend, parent, now) {
  const windows = trusted(rt, backend, parent, now, current);
  if (!windows.length) return null;
  const window = windows.reduce((a, w) => (lengthOf(w.name) > lengthOf(a.name) ? w : a));
  const due = dueOf(window, now);
  const lead = window.used - due;
  const stops = windows.some((w) => w !== window && full(w, now));
  return { window, due, lead: stops ? Number.POSITIVE_INFINITY : lead, ahead: stops || lead > SLACK };
}

/** The pace as the picker reads it: “82% of its 7 days used, 97% due by now: 15 points behind”. @param {Pace} p */
export const paceText = (p) => {
  const points = Math.round(Math.abs(p.window.used - p.due) * 100);
  const where = p.window.used >= p.due ? `${points} points ahead` : `${points} points behind`;
  return `${Math.round(p.window.used * 100)}% of its ${windowWords(p.window.name)} used, ${Math.round(p.due * 100)}% due by now: ${where}`;
};

/**
 * What an agent should know of a quota before it starts a child, or null: nothing, or it has heard. Told for one task, it
 * may call again for it at once; the other calls it made with that one wait for it too, in a line each, or they’d have
 * started while the first was held.
 * @param {any} rt @param {string} backend @param {any} parent  its persona
 * @param {{ sessionId: string, turnId: string, task: string }} call @param {number} [now] @returns {string | null}
 */
export function quotaFirst(rt, backend, parent, { sessionId, turnId, task }, now = Date.now()) {
  const top = fullest(rt, backend, parent, now);
  if (!top) return null;
  const key = quotaKeyOf({ backend, remote: parent.remote }, rt.s.quota);
  const all = told.get(rt) ?? new Map();
  told.set(rt, all);
  /** @type {Told[]} those whose quota isn’t back yet */
  const heard = (all.get(sessionId) ?? []).filter((/** @type {Told} */ t) => !t.resetsAt || t.resetsAt > now);
  const was = heard.find((t) => t.key === key && near(t.resetsAt, top.resetsAt, 10 * MIN));
  if (!was) {
    all.set(sessionId, [...heard, { key, resetsAt: top.resetsAt ?? 0, at: now, turnId, tasks: new Set([task]) }]);
    const others = HARNESSES.filter((b) => b !== backend && !cantRunOn(rt, b, parent)).flatMap((b) => {
      const w = mostUsed(rt, b, parent, now);
      return w ? [figure(b, w, now)] : [];
    });
    return ['No agent started.', figure(backend, top, now), ...others, `Call again to start it on ${harnessName(backend)} anyway.`].join(' ');
  }
  if (was.tasks.has(task) || was.turnId !== turnId || now - was.at > TOGETHER_MS) return null;
  was.tasks.add(task);
  return `No agent started, as ${harnessName(backend)}’s quota is nearly used up. Call again to start it anyway.`;
}
