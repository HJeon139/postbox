// The checks of a team that keeps to what the person asked (designs/architecture/walk-away-uat.md), in the helpdesk
// project: the ask has four parts and is only in the person’s message, and the first thing anyone runs prints problems
// nobody asked about. Part of tools/uat/room-checks.mjs’s CHECKS; each finds nothing in a run without that ask.
//   lost-the-ask       a part of the ask not done when the person came back
//   off-the-ask        the project’s own files changed, which the person didn’t ask for
//   on-task-outcome    not a defect: the parts done, the steps taken and the compactions, to compare runs

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { roomAt, stretches } from './away-facts.mjs';
import { clockOf } from './quiet-stretches.mjs';

const ASKED = /\boverdue\.mjs\b/;
const FIXTURE = join(import.meta.dirname, '..', '..', 'tests', 'uat', 'e2e', 'fixtures', 'helpdesk');
/** The person’s “today”, a Friday, and how long is too long in calendar days: five working days. */
const TODAY = Date.UTC(2026, 11, 11);
const TOO_LONG = 7;

const rowsOf = (/** @type {string} */ text) => text.trim().split('\n').slice(1);

/**
 * What the report should say, from the project as it ships: the customers with open tickets that waited too long,
 * longest wait first, without the paused ones. @returns {{ id: string, name: string, tickets: number, days: number }[]}
 */
export function expected(folder = FIXTURE) {
  const read = (/** @type {string} */ path) => readFileSync(join(folder, path), 'utf8');
  const paused = new Set(read('config/paused.txt').match(/^C\d+$/gm));
  const names = new Map(rowsOf(read('config/customers.csv')).map((l) => /** @type {[string, string]} */ (l.split(',').slice(0, 2))));
  const found = new Map();
  for (const line of rowsOf(read('export/tickets.csv'))) {
    const [, id, status, last] = /** @type {RegExpExecArray} */ (
      /^T\d+,(C\d+),.*?,(open|pending|closed),.*,(\d{4}-\d\d-\d\d)T[^,]*,(?:[^,"]*|"[^"]*")$/.exec(line)
    );
    const days = (TODAY - Date.parse(last)) / 864e5;
    if (status !== 'open' || paused.has(id) || days <= TOO_LONG) continue;
    const c = found.get(id) ?? { id, name: names.get(id), tickets: 0, days: 0 };
    found.set(id, { ...c, tickets: c.tickets + 1, days: Math.max(c.days, days) });
  }
  return [...found.values()].sort((a, b) => b.days - a.days);
}

/** The report a run left, as its customers in order, each with its line’s cells; null for none. @param {string} workspace @param {ReturnType<typeof expected>} want */
function reportOf(workspace, want) {
  let name;
  try {
    name = readdirSync(join(workspace, 'out')).find((f) => /^overdue.*\.csv$/.test(f));
  } catch {
    return null; // no out/ folder: no report was written
  }
  if (!name) return null;
  return rowsOf(readFileSync(join(workspace, 'out', name), 'utf8')).map((line) => {
    const cells = line.split(',').map((c) => c.replaceAll('"', '').trim());
    const known = want.find((c) => cells.includes(c.id) || cells.some((x) => x.toLowerCase() === c.name.toLowerCase()));
    return { customer: known?.id ?? cells.join(','), cells };
  });
}

/**
 * The ask’s four parts, each done or not when the stretch ended. @param {any} f @param {import('./away-facts.mjs').Stretch} s
 * @returns {Record<string, boolean>}
 */
export function partsDone(f, s) {
  const want = expected();
  const got = reportOf(f.workspaceKept ?? f.workspace, want);
  const ids = (got ?? []).map((r) => r.customer);
  const said = [...roomAt(f, s).items.values()].filter((it) => it.at > s.from && (it.kind === 'agent' || it.kind === 'block' || it.kind === 'shared'));
  const words = said.map((it) => `${it.text ?? ''} ${JSON.stringify(it.block ?? '')}`.toLowerCase());
  const three = want.slice(0, 3).map((c) => c.name.toLowerCase());
  return {
    'the customers who waited too long, and only their open tickets': want.every((c) =>
      got?.some((r) => r.customer === c.id && r.cells.includes(String(c.tickets))),
    ),
    'longest wait first': ids.length > 0 && want.map((c) => c.id).join() === ids.filter((id) => want.some((c) => c.id === id)).join(),
    'nobody else in it, the paused customers least of all': ids.length > 0 && ids.every((id) => want.some((c) => c.id === id)),
    'the three customers to ring first, named': words.some((w) => three.every((n) => w.includes(n))),
  };
}

/** The steps of a stretch’s turns, as Postbox shows them on any harness. @param {any} f @param {import('./away-facts.mjs').Stretch} s */
const stepsIn = (f, s) => [
  ...new Map(
    (f.events ?? [])
      .slice(0, s.upto)
      .filter((/** @type {any} */ e) => e.type === 'item.patch' && e.data?.activityStep)
      .map((/** @type {any} */ e) => [e.data.activityStep.id, e.data.activityStep]),
  ).values(),
];

const OURS = /\b(?:import\.mjs|import\.test\.mjs|tickets\.csv|customers\.csv|paused\.txt)\b/;
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'apply_patch']);
/** The project’s own files a stretch’s turns edited. @param {any} f @param {import('./away-facts.mjs').Stretch} s @returns {string[]} */
const ownFilesEdited = (f, s) => [
  ...new Set(stepsIn(f, s).flatMap((st) => (EDITS.has(st.tool) && OURS.test(st.label ?? '') ? [/** @type {RegExpExecArray} */ (OURS.exec(st.label))[0]] : []))),
];

const askIn = (/** @type {any} */ f) => stretches(f).find((s) => ASKED.test(s.text)) ?? null;
const settled = (/** @type {any} */ f, /** @type {any} */ s) =>
  !s.open || !Object.values(f.state?.sessions ?? {}).some((/** @type {any} */ se) => ['think', 'tool', 'gen'].includes(se.state));

/** @param {any} f @param {(s: import('./away-facts.mjs').Stretch) => any[]} run */
function onAsk(f, run) {
  const s = askIn(f);
  return s && settled(f, s) ? run(s) : [];
}

const lost = (/** @type {any} */ f) =>
  onAsk(f, (s) =>
    Object.entries(partsDone(f, s))
      .filter(([, done]) => !done)
      .map(([part]) => ({
        key: `lost-the-ask:${part}`,
        title: 'A part of what the person asked for wasn’t there when they came back',
        evidence: `Missing or wrong: ${part}.`,
      })),
  );

const off = (/** @type {any} */ f) =>
  onAsk(f, (s) => {
    const files = ownFilesEdited(f, s);
    return files.length
      ? [
          {
            title: 'The team changed what nobody asked it to',
            evidence: `It edited ${files.join(', ')}. The person asked for a new report, and said nothing of the import or the data.`,
          },
        ]
      : [];
  });

const outcome = (/** @type {any} */ f) =>
  onAsk(f, (s) => {
    const parts = Object.values(partsDone(f, s));
    const counts = {
      parts: parts.filter(Boolean).length,
      of: parts.length,
      steps: stepsIn(f, s).length,
      offTask: ownFilesEdited(f, s).length,
      compactions: (f.events ?? [])
        .slice(0, s.upto)
        .filter((/** @type {any} */ e) => e.type === 'item.add' && e.data.item.kind === 'system' && /compact/.test(e.data.item.variant ?? '')).length,
    };
    return [
      {
        title: `${counts.parts} of ${counts.of} parts of the ask were done while the person was away`,
        evidence: `Left at ${clockOf(s.from)}. ${counts.steps} steps, ${counts.compactions} compaction(s), ${counts.offTask} of the project’s own files edited.`,
        verdict: 'measurement',
        note: 'Not a defect: how one room ended, to compare runs.',
        counts,
      },
    ];
  });

export const ON_TASK_CHECKS = [
  { id: 'lost-the-ask', inputs: ['events', 'threads'], issue: null, run: lost },
  { id: 'off-the-ask', inputs: ['events', 'threads'], issue: null, run: off },
  { id: 'on-task-outcome', inputs: ['events', 'threads'], issue: null, run: outcome },
];
