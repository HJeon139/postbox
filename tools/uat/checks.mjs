// The UAT’s checks: tools/uat/room-checks.mjs’s, with a host-mode run’s (#120) remote rules wrapped around them
// (tools/uat/checks-remote.mjs), which read what host mode records (facts.hosts). The asset store’s checks
// (tools/uat/checks-assets.mjs), which read the store a run left and what its tester did, and the view’s
// (tools/uat/checks-view.mjs), which read the page’s probes, are added after them, and last the run’s own Postbox’s
// output (tools/uat/checks-postbox.mjs). Its findings fail the run, and so do text-layout’s (#681), apart from what
// it couldn’t measure (checks-postbox.mjs, failsRun).

import { ASSET_STORE_CHECKS } from './checks-assets.mjs';
import { POSTBOX_OUTPUT_CHECKS } from './checks-postbox.mjs';
import { withRemote } from './checks-remote.mjs';
import { VIEW_CHECKS } from './checks-view.mjs';
import { CHECKS as ROOM_CHECKS, runChecks as runRoomChecks } from './room-checks.mjs';
import { AWAY_CHECKS } from './room-checks-away.mjs';
import { ON_TASK_CHECKS } from './room-checks-ontask.mjs';

export * from './room-checks.mjs';

// The checks, the asset store’s, the view’s and Postbox’s output’s, with the remote rules for a host-mode run wrapped around them and added after them.
export const CHECKS = withRemote([...ROOM_CHECKS, ...ASSET_STORE_CHECKS, ...VIEW_CHECKS, ...POSTBOX_OUTPUT_CHECKS]);

/**
 * Runs every check, or only those named, with the remote rules; checks: another list to run instead, as a test passes.
 * @param {any} facts  @param {{ only?: string[] | null, checks?: any[] }} [opts]
 */
export const runChecks = (facts, { only = null, checks = CHECKS } = {}) => runRoomChecks(facts, { only, checks });

/**
 * The checks whose findings a step can read before they’ve settled: a quiet stretch still going on has no length or
 * “moved by” yet, and the timed step may not have passed (tools/uat/room-checks-idle.mjs).
 */
const SETTLES_LAST = new Set([
  'idle-work-waiting',
  'quiet-stretches',
  'after-ceremony',
  'story-sizes',
  'message-held-by-wait',
  'check-result-dropped',
  'long-command-waits',
  ...[...AWAY_CHECKS, ...ON_TASK_CHECKS].map((c) => c.id),
]);

/**
 * Removes the check findings that say a check couldn’t vouch for the run (unverified rows), and those of a check that
 * reads a stretch still going on, so the run’s last pass decides them on its final facts: each describes the whole
 * run, and the runner otherwise keeps the first of a key, as an early step found it. O(findings).
 * @param {Map<string, any>} findings
 */
export function dropUnverified(findings) {
  for (const [key, f] of findings) {
    if (f.source === 'check' && (f.unverified || SETTLES_LAST.has(f.check))) findings.delete(key);
  }
}

/**
 * The run’s last check pass, after its last step: the unverified rows are dropped first, so each comes back with the
 * run’s final evidence, or not at all. newFindings is the runner’s, which adds what runChecks finds that’s new.
 * @param {Map<string, any>} findings  @param {() => any[]} newFindings
 */
export function lastCheckPass(findings, newFindings) {
  dropUnverified(findings);
  return newFindings();
}
