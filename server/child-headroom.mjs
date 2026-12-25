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
export function span(ms) {
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / MIN))} min`;
  if (ms < 48 * HOUR) return `${Math.floor(ms / HOUR)} h`;
  return `${Math.floor(ms / (24 * HOUR))} d`;
}

/**
 * A harness’s windows of its default limit only. A named one is another pool: Antigravity’s Claude and GPT models’, which
 * a helper there shouldn’t be steered to, since a harness tests its own model, or a Codex limit of one model alone.
 * @param {any} report
 */
const ownWindows = (report) => (Array.isArray(report?.windows) ? report.windows.filter((/** @type {any} */ w) => !w.limit) : []);

/** Whether a window has reset since it was read, so its figure no longer holds. @param {any} w @param {number} now */
const pastReset = (w, now) => w.resetsAt !== null && w.resetsAt <= now;

/**
 * Whether the harness’s own limit is used up now: one of its windows is full and hasn’t reset, or its report says out,
 * has no other pool that could have said it (as Claude’s has none), and no window of its has reset since. A report’s
 * status covers every pool (quota-windows.mjs).
 * @param {any} report @param {any[]} own @param {number} now
 */
function isOut(report, own, now) {
  if (own.some((w) => w.used >= 1 && !pastReset(w, now))) return true;
  return report.status === 'out' && own.length === report.windows.length && !own.some((w) => pastReset(w, now));
}

/** How long ago a window was read: its own time, as a sparse update leaves older windows with theirs. @param {any} w @param {any} report @param {number} now */
function age(w, report, now) {
  const at = Number.isFinite(w.seenAt) ? w.seenAt : report.seenAt;
  return Number.isFinite(at) ? `read ${span(Math.max(0, now - at))} ago` : '';
}

/** One window: its length, the share used, when it resets, and, when given, how old its reading is. @param {any} w @param {number} now @param {string} [read] */
function windowText(w, now, read = '') {
  return `${w.name} ${Math.round(w.used * 100)}% used${resetText(w, now)}${read ? `, ${read}` : ''}`;
}

/** When a window resets, or that it has since its reading. @param {any} w @param {number} now */
function resetText(w, now) {
  if (w.resetsAt === null) return '';
  if (pastReset(w, now)) return ', reset since';
  return `, resets in ${span(w.resetsAt - now)}`;
}

/**
 * One harness’s line: its windows, with how old the reading is once for all when they were read together, or for each.
 * @param {string} backend @param {any} report @param {number} now
 */
function harnessLine(backend, report, now) {
  const windows = ownWindows(report);
  if (!windows.length) return `- ${harnessName(backend)}: no usage reading`;
  const out = isOut(report, windows, now) ? 'out. ' : '';
  const reads = windows.map((w) => age(w, report, now));
  const together = reads.every((r) => r === reads[0]);
  const text = windows.map((w, i) => windowText(w, now, together ? '' : reads[i])).join('; ');
  return `- ${harnessName(backend)}: ${out}${text}${together && reads[0] ? ` (${reads[0]})` : ''}`;
}

/**
 * The lines for each harness. @param {{ backend: string, report: any }[]} rows @param {number} now
 */
export function headroomText(rows, now) {
  return rows.map(({ backend, report }) => harnessLine(backend, report, now)).join('\n');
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
  // With only its own harness to name, there’s no choice to inform.
  return rows.length > 1 ? headroomText(rows, now) : '';
}
