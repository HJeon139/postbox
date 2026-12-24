// Each harness’s quota as an agent reads it when it chooses one for a temporary agent (#2634): in burndown-2 on #2630,
// 12 of 12 ran on their parent’s harness, with nothing to say another had room. The figures are the quota records
// Postbox already keeps (quota-usage.mjs), as each harness last reported them. Postbox doesn’t know the person’s caps,
// so it shows none, and it names no preference: the agent weighs them (designs/architecture/child-sessions.md,
// “Who it is, and what it may do”).

import { quotaKeyOf } from '../shared/quota-key.mjs';
import { cantRunOn, HARNESSES, harnessName } from './child-harness.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** A span as a reader would say it, rounded down: 30 min, 3 h, 2 d. @param {number} ms */
function span(ms) {
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / MIN))} min`;
  if (ms < 48 * HOUR) return `${Math.floor(ms / HOUR)} h`;
  return `${Math.floor(ms / (24 * HOUR))} d`;
}

/**
 * A harness’s windows of its default limit only. A named one is another pool: Antigravity’s Claude and GPT models’, which
 * a helper there shouldn’t be steered to, since a harness tests its own model. @param {any} report
 */
const ownWindows = (report) => (Array.isArray(report?.windows) ? report.windows.filter((/** @type {any} */ w) => !w.limit) : []);

/**
 * Whether the harness’s own limit is used up: one of its windows is full, or its report says out and has no other pool
 * that could have said it, as Claude’s has none. A report’s status covers every pool (quota-windows.mjs).
 * @param {any} report @param {any[]} own
 */
function isOut(report, own) {
  if (own.some((w) => w.used >= 1)) return true;
  return report.status === 'out' && own.length === report.windows.length;
}

/** One window: its length, the share used and when it resets. @param {any} w @param {number} now */
function windowText(w, now) {
  return `${w.name} ${Math.round(w.used * 100)}% used${resetText(w.resetsAt, now)}`;
}

/** When a window resets, or that it has since its reading, so its figure no longer holds. @param {number | null} at @param {number} now */
function resetText(at, now) {
  if (at === null) return '';
  if (at <= now) return ', reset since';
  return `, resets in ${span(at - now)}`;
}

/**
 * The lines for each harness: its windows and how old the reading is, or that it has none.
 * @param {{ backend: string, report: any }[]} rows @param {number} now
 */
export function headroomText(rows, now) {
  return rows
    .map(({ backend, report }) => {
      const windows = ownWindows(report);
      if (!windows.length) return `- ${harnessName(backend)}: no usage reading`;
      const out = isOut(report, windows) ? 'out. ' : '';
      const age = Number.isFinite(report.seenAt) ? ` (read ${span(Math.max(0, now - report.seenAt))} ago)` : '';
      return `- ${harnessName(backend)}: ${out}${windows.map((w) => windowText(w, now)).join('; ')}${age}`;
    })
    .join('\n');
}

/**
 * The headroom of each harness an agent can name, where it runs: its place’s quota record, or the record of the account
 * that place shares. One read of the state’s quota per harness, whatever the room’s history.
 * @param {any} rt @param {any} persona @param {number} [now]
 */
export function headroomFor(rt, persona, now = Date.now()) {
  const quotas = rt.s.quota ?? {};
  const rows = HARNESSES.filter((backend) => !cantRunOn(rt, backend, persona)).map((backend) => {
    const key = quotaKeyOf({ backend, remote: persona.remote }, quotas);
    return { backend, report: Object.hasOwn(quotas, key) ? quotas[key] : null };
  });
  return headroomText(rows, now);
}
