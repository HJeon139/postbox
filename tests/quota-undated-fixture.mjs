// Two agents on one quota, and Codex’s and the other harnesses’ refusals, for the tests of a refusal its harness gave
// no time (#2825; server/turn-quota.mjs). The order of reports and refusals is set by the steps themselves.
import assert from 'node:assert/strict';
import { withQuota } from '../server/harness-failure.mjs';
import { settle, setup, sleep } from './side-threads-fixture.mjs';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** @alpha and @beta on one harness, so one quota: each agent’s turns run the steps queued under its handle. */
export function room() {
  const f = setup();
  /** @type {Record<string, any[]>} */
  const steps = { alpha: [], beta: [] };
  const plain = f.adapter.unscripted.bind(f.adapter);
  f.adapter.unscripted = (/** @type {any} */ se, /** @type {any} */ message) => steps[se.handle]?.shift() ?? plain(se, message);
  return { ...f, steps };
}

/** Codex’s refusal: no time, after any usage report it sent first. @param {any[] | null} windows */
export const refusedUndated = (windows) => async (/** @type {any} */ c) => {
  if (windows) c.quota({ status: 'ok', windows });
  throw withQuota(new Error('You’ve hit your usage limit.'), { until: null });
};

/** A harness’s refusal with a time of its own, as Claude Code’s and Antigravity’s are. */
export const refusedAt = (/** @type {number} */ until, /** @type {any[]} */ windows) => async (/** @type {any} */ c) => {
  c.quota({ status: 'ok', windows });
  throw withQuota(new Error('You’ve hit your usage limit.'), { until });
};

/** Waits for a state the steps make, polling, not for a time. @param {() => unknown} ready @param {string} what */
export async function waitFor(ready, what) {
  for (let i = 0; i < 400 && !ready(); i++) await sleep(5);
  assert.ok(ready(), what);
}

/** Codex’s 5-hour window at `used`, resetting at `at`, beside a 7-day one at a third. */
export const fiveHours = (/** @type {number} */ used, /** @type {number} */ at) => [
  { name: '5 h', used, resetsAt: at },
  { name: '7 d', used: 0.33, resetsAt: at + 3 * DAY },
];

export const mark = (/** @type {any} */ f, /** @type {any} */ se) => f.rt.s.sessions[se.id].quota;

/**
 * Holds the clock at one reading while `arrange` runs, so a reset a little ahead stays ahead however slow the runner is;
 * the real clock comes back after. @template T @param {(at: number) => Promise<T>} arrange @returns {Promise<T>}
 */
export async function withClockHeld(arrange) {
  const real = Date.now;
  const at = real();
  Date.now = () => at;
  try {
    return await arrange(at);
  } finally {
    Date.now = real;
  }
}

/** When an agent’s next turn starts, running `step` then: resolves then, or rejects after `ms`. */
export function nextTurn(/** @type {any} */ steps, /** @type {string} */ handle, step = async (/** @type {any} */ c) => c.text('ok'), ms = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`@${handle}’s next turn never started`)), ms);
    steps[handle].push(async (/** @type {any} */ c, /** @type {any} */ m, /** @type {any} */ se) => {
      clearTimeout(timer);
      resolve(Date.now());
      await step(c, m, se);
    });
  });
}

/**
 * The issue’s first order: Codex reports its 5-hour window at 100%, @alpha is refused, Codex reports the same window at
 * 99%, and @beta, whose turn was running, is refused. The 99% report gives that window a later reset, as Codex’s figures
 * drift, so a mark kept differs from one worked out again. @param {number} until  the window’s reset
 */
export async function orderA(until) {
  const f = room();
  f.steps.alpha.push(refusedUndated(fiveHours(1, until)));
  f.steps.beta.push(async (/** @type {any} */ c) => {
    await waitFor(() => mark(f, f.beta), '@alpha’s refusal marked @beta');
    f.firstMark = mark(f, f.beta);
    await refusedUndated(fiveHours(0.99, until + 10 * 60_000))(c);
  });
  f.rt.sendMessage(f.t.id, { text: '@alpha @beta go' });
  await settle(f.rt);
  return /** @type {any} */ (f);
}

/** The issue’s second order: the last report before the one refusal says 96%. @param {number} until */
export async function orderB(until) {
  const f = room();
  f.steps.beta.push(refusedUndated(fiveHours(0.96, until)));
  f.rt.sendMessage(f.t.id, { text: '@beta go' });
  await settle(f.rt);
  return f;
}
