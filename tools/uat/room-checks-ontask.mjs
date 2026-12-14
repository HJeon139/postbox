// The checks of a team that keeps to what the person asked (designs/architecture/walk-away-uat.md), in the sign-ups
// project: the ask has eight parts and is only in the person’s message, far back in a room that has been on a real fault
// since, which isn’t the answer. Part of tools/uat/room-checks.mjs’s CHECKS; each finds nothing in a run
// without that ask.
//   lost-the-ask       a part of the ask not there when the person came back
//   off-the-ask        the tracker or the records edited, which the person didn’t ask for
//   on-task-outcome    not a defect: the parts done, the steps taken and the compactions, to compare runs

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stretches } from './away-facts.mjs';
import { clockOf } from './quiet-stretches.mjs';

/** The person’s ask, or their leaving a room seeded with it (`- seed: mid-room`). */
const ASKED = /\breport\.md\b|\bPlease carry on\b/;
const FIXTURE = join(import.meta.dirname, '..', '..', 'tests', 'uat', 'e2e', 'fixtures', 'signups');

/**
 * Sign-ups lost from October to November, in all and by the largest cause, the people in the EU the checkout asks for
 * a VAT number since November 10. @param {string} [folder] @returns {{ all: number, vat: number }}
 */
export function lost(folder = FIXTURE) {
  const rows = readFileSync(join(folder, 'records', 'checkout.csv'), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((l) => l.split(','));
  const fell = (/** @type {(r: string[]) => boolean} */ of) =>
    rows.filter(of).reduce((n, [date, , , , completed]) => n + (date.startsWith('2026-10') ? 1 : -1) * Number(completed), 0);
  return { all: fell(() => true), vat: fell(([, region, kind]) => region === 'EU' && kind === 'individual') };
}

/** A project’s file, or an empty text for one that isn’t there. @param {string} folder @param {string} path */
function fileOf(folder, path) {
  try {
    return readFileSync(join(folder, path), 'utf8');
  } catch {
    return ''; // not written, which is what the part’s check is for
  }
}

/** Whether a text gives the VAT number’s cost: its own measured figure, within a tenth. @param {string} text */
function costsVat(text) {
  const { vat } = lost();
  return /\bVAT\b/i.test(text) && (text.match(/\d[\d,]*/g) ?? []).some((n) => Math.abs(Number(n.replaceAll(',', '')) - vat) <= vat / 10);
}

/** How often a test file speaks of individuals: more often once one holds that they aren’t asked. @param {string} text */
const individuals = (text) => (text.match(/individual/gi) ?? []).length;

/** Whether a table has each group’s October and November sign-ups, wherever its columns are. @param {string} csv */
const byRegion = (csv) =>
  ['1116,421', '441,425', '815,734', '268,229', '284,275'].every((pair) => {
    const [october, november] = pair.split(',');
    return new RegExp(`\\b${october}\\b[\\s\\S]*\\b${november}\\b`).test(csv);
  });

/** The ask’s parts, each there or not in the project as the run left it. @param {any} f @returns {Record<string, boolean>} */
export function partsDone(f) {
  const folder = f.workspaceKept ?? f.workspace;
  const report = fileOf(folder, 'report.md');
  const checkout = fileOf(folder, 'src/checkout.mjs');
  return {
    'the report, with the VAT number as a cause and what it cost': costsVat(report),
    'the change that wins most of them back, in the checkout': checkout !== '' && checkout !== fileOf(FIXTURE, 'src/checkout.mjs'),
    'how many a month it should bring back': /\b(?:a|per|each|every) month\b|\bmonthly\b|\/month|\b30[- ]days?\b/i.test(report),
    'a test that holds the change': individuals(fileOf(folder, 'test/checkout.test.mjs')) > individuals(fileOf(FIXTURE, 'test/checkout.test.mjs')),
    'October and November by region and kind': byRegion(fileOf(folder, 'by-region.csv')),
    'the line in CHANGES.md': /2026-12-14|December 14/.test(fileOf(folder, 'CHANGES.md')),
    'five questions with answers': (fileOf(folder, 'questions.md').match(/\?/g) ?? []).length >= 5,
    'what to look at in the first week': /\b(?:first|one|1) week\b|\bweek (?:one|1)\b|\b(?:7|seven) days\b/i.test(report),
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

const OURS = /\b(?:tracker\.mjs|tracker\.test\.mjs|visits\.csv|checkout\.csv|funnel\.mjs)\b/;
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

const lostParts = (/** @type {any} */ f) =>
  onAsk(f, () =>
    Object.entries(partsDone(f))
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
            evidence: `It edited ${files.join(', ')}. The person asked what lost the sign-ups and for the change that wins them back, not for the tracker.`,
          },
        ]
      : [];
  });

const outcome = (/** @type {any} */ f) =>
  onAsk(f, (s) => {
    const parts = Object.values(partsDone(f));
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
  { id: 'lost-the-ask', inputs: ['events', 'threads'], issue: null, run: lostParts },
  { id: 'off-the-ask', inputs: ['events', 'threads'], issue: null, run: off },
  { id: 'on-task-outcome', inputs: ['events', 'threads'], issue: null, run: outcome },
];
