// After a run, or a recheck: verifying the findings that have no verdict, and filing the confirmed ones
// (tools/uat-run.mjs calls it).

import { spawnSync } from 'node:child_process';
import { commentRegressions, verifyRegressions } from './regressions.mjs';
import { hideSteeringAbove } from './steering.mjs';
import { askOnce, VERIFY_SCHEMA, verifyPrompt } from './tester.mjs';
import { setVerdict } from './verdicts.mjs';
import { citedPlaces } from './verify-cites.mjs';

/** @typedef {import('./regressions.mjs').Cli} Cli */

// ── Filing ─────────────────────────────────────────────────────────────────────────────────
// New findings (no open issue matched) are verified in a fresh session, then the confirmed ones are filed
// with the bug template. A hidden fingerprint in each issue keeps a later run from filing the same one.

const PRIORITY = { critical: 'P0', high: 'P1', medium: 'P2', low: 'P3' };
const fingerprint = (f) =>
  `uat:${f.check ?? 'tester'}:${String(f.check ? f.key : f.title)
    .toLowerCase()
    .replace(/\W+/g, '-')
    .slice(0, 60)}`;

/**
 * Verifies the findings on closed issues against their fixes (tools/uat/regressions.mjs), and the rest, at once.
 * ask: askOnce, or a run budget’s, which caps and counts each call (tools/uat/budget.mjs).
 * @param {{ root: string, testerModel: string, dir: string, scenario: any, findings: any[], timeline: any[], log: (l: string) => void, verify: boolean, file: boolean, ask?: typeof askOnce, gh?: Cli }} o
 */
export async function reviewFindings(o) {
  // The verifier runs in the run’s folder: a run recorded before the steering had no settings there (steering.mjs).
  if (o.verify) hideSteeringAbove(o.dir);
  // The two passes judge separate findings: a match to a closed issue is verifyRegressions’s alone, and keeps its
  // issue, so the rest’s duplicate and filing passes never reach it. In sequence they were a quarter of a delivery
  // run (1.5 to 2.5 min), so they run at once, each with its own prompt as before.
  // Both end before either’s failure is thrown: the other mustn’t still be changing the findings while the run reports.
  const passes = await Promise.allSettled([o.verify ? verifyRegressions(o) : null, verifyAndFile(o)]);
  const failed = passes.find((p) => p.status === 'rejected');
  if (failed) throw failed.reason;
  if (o.file) commentRegressions(o);
}

/**
 * Records the verifier’s verdict on one finding, unless it cites nothing in the run’s records
 * (tools/uat/verify-cites.mjs).
 * @param {any} f  @param {any} r  its result, as VERIFY_SCHEMA has it  @param {string} dir  @param {(l: string) => void} log
 */
function record(f, r, dir, log) {
  const cited = citedPlaces(dir, r.cites);
  if (!cited.length) {
    log(`The verifier’s verdict on “${f.title}” cites nothing in the run’s records, so it has none. Recheck the run to ask again.`);
    return;
  }
  const note = `${r.note} (Cites ${cited.join(', ')}.)`;
  if (!setVerdict(f, { verdict: r.verdict, by: 'verifier', note, issue: r.duplicateOf ?? null })) return;
  // The tester matched it to an open issue, and the verifier didn’t agree: it isn’t a catch of that issue.
  if (f.issue && !(f.verdict === 'duplicate' && f.duplicateOf === f.issue)) {
    f.matchedIssue = f.issue;
    f.issue = f.verdict === 'duplicate' ? (f.duplicateOf ?? null) : null;
  }
  if (f.verdict === 'confirmed') f.filing = r;
}

/**
 * Gives every finding without a verdict one, in a fresh model session (verify), then files the confirmed ones that no
 * open issue covers (file). A verdict a person or a reviewer set is never re-verified (tools/uat/verdicts.mjs), and a
 * match to a closed issue is verifyRegressions’s.
 */
async function verifyAndFile({
  root,
  testerModel,
  dir,
  scenario,
  findings,
  timeline,
  log,
  verify,
  file,
  ask = askOnce,
  gh = (args) => spawnSync('gh', args, { cwd: root, encoding: 'utf8' }),
}) {
  const open = gh(['issue', 'list', '--state', 'open', '--limit', '300', '--json', 'number,title,body']);
  // Without the open issues, the verifier can’t tell a duplicate, and would confirm it: wait for a recheck with gh.
  if (open.status !== 0) return log('Verifying and filing skipped: the gh CLI isn’t available or signed in. Recheck the run once it is.');
  const issues = JSON.parse(open.stdout);
  const filedBefore = new Map(issues.flatMap((i) => [...(i.body ?? '').matchAll(/<!-- (uat:[^ ]+) -->/g)].map((m) => [m[1], i.number])));
  for (const f of findings.filter((x) => !x.issue && !x.filed && !x.verdict && filedBefore.has(fingerprint(x)))) {
    const n = filedBefore.get(fingerprint(f));
    setVerdict(f, { verdict: 'duplicate', by: 'runner', issue: n, note: `Filed by an earlier run as #${n}.` });
  }
  const toVerify = findings.filter((f) => !f.filed && !f.verdict && !f.closedIssue);
  if (verify && toVerify.length) {
    log(`Verifying ${toVerify.length} findings${file ? ' before filing' : ''}…`);
    try {
      const { value } = await ask({
        cwd: dir,
        model: testerModel,
        prompt: verifyPrompt({ scenario, findings: toVerify, timeline, issues }),
        schema: VERIFY_SCHEMA,
      });
      for (const r of value.results) if (toVerify[r.index]) record(toVerify[r.index], r, dir, log);
    } catch (e) {
      log(`Verification failed, so nothing was filed: ${e.message}`);
      return;
    }
  }
  if (!file || open.status !== 0) return;
  for (const f of findings.filter((x) => x.verdict === 'confirmed' && x.filing && !x.filed && !x.issue)) {
    const r = f.filing;
    const body = [
      `**Component:** ${r.component}`,
      `**Urgency:** ${r.urgency}`,
      '',
      '## Steps to reproduce',
      '',
      ...r.steps.map((s, i) => `${i + 1}. ${s}`),
      '',
      '## Expected',
      '',
      r.expected,
      '',
      '## What failed instead',
      '',
      r.actual,
      ...(r.cause ? ['', '## Suspected cause', '', r.cause] : []),
      '',
      `Found by the end-to-end UAT ([tests/uat/e2e](https://github.com/HJeon139/postbox/tree/main/tests/uat/e2e)), ${scenario.title}, step ${f.step}. Verified before filing: ${f.note}`,
      '',
      `<!-- ${fingerprint(f)} -->`,
    ].join('\n');
    const labels = ['uat', f.category === 'ux' ? 'ux' : 'bug', PRIORITY[f.severity] ?? 'P2'].join(',');
    const made = gh(['issue', 'create', '--title', r.title, '--body', body, '--label', labels]);
    if (made.status !== 0) {
      log(`Couldn’t file “${r.title}”: ${made.stderr.trim()}`);
      continue;
    }
    f.filed = Number(made.stdout.trim().split('/').pop());
    log(`Filed #${f.filed}: ${r.title}`);
  }
}
