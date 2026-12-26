// The scenario a run plays, from its options (moved out of tools/uat-run.mjs, which is at its length ceiling): its file
// read and parsed, cut to the phases --phases names (tools/uat/phases.mjs), host mode applied, and the run refused
// before anything starts when it would need --compat or --release, or names a trigger that doesn’t exist in a phase
// it plays.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitRemoteRefusal } from './git-remote.mjs';
import { hostMode } from './hosts-options.mjs';
import { tagRepo } from './hosts-stage.mjs';
import { phasesOf, selectPhases } from './phases.mjs';
import { onIssue } from './repo-room.mjs';
import { backendsOf, compatBackends, parseScenario, releaseGate, retiredMode } from './scenario.mjs';
import { unknownTriggers } from './triggers.mjs';

/**
 * The scenario with --backends over its own `- backends:`, so one scenario runs on any mix of models. A part it can’t
 * read, or an agent the scenario doesn’t have, is refused rather than run on Claude.
 * @param {any} scenario @param {string|undefined} spec
 */
export function placedOn(scenario, spec) {
  if (!spec) return scenario;
  const backends = backendsOf(spec);
  const named = Object.keys(backends);
  if (named.length !== spec.split(',').length) throw new Error(`--backends takes agent=backend:model, separated by commas, not “${spec}”.`);
  const unknown = named.filter((h) => !scenario.agents.includes(h));
  if (unknown.length) throw new Error(`--backends names @${unknown.join(', @')}, and the scenario’s agents are @${scenario.agents.join(', @')}.`);
  return { ...scenario, backends: { ...scenario.backends, ...backends } };
}

/**
 * @param {Record<string, any>} opt  the runner’s options  @param {string} root  the checkout
 * @returns {{ name: string, hosts: any[], placement: Record<string, string>, scenario: any, phases: number[]|null, gate: { error: string|null, env: Record<string, string> } }}
 */
export function runScenario(opt, root) {
  const scenarioFile = existsSync(opt.scenario) ? opt.scenario : join(root, 'tests', 'uat', 'e2e', 'scenarios', `${opt.scenario}.md`);
  const name = opt.scenario.replace(/^.*\//, '').replace(/\.md$/, '');
  // Host mode (#120): agents on other machines over ssh (--host), Claude Code only (tools/uat/hosts-options.mjs).
  const parsed = onIssue(placedOn(parseScenario(readFileSync(scenarioFile, 'utf8')), opt.backends), opt.issue);
  const phases = phasesOf(opt, parsed.phases.length);
  const { hosts, placement, scenario } = hostMode(opt, name, selectPhases(parsed, phases), tagRepo(root));
  const refused = gitRemoteRefusal(scenario);
  if (refused) throw new Error(refused);
  const other = compatBackends(scenario);
  if (other.length && !opt.compat && !opt.release)
    throw new Error(
      `This scenario puts agents on ${other.join(' and ')}, so it’s a compatibility run, which runs only when asked: it uses that harness’s credits, and a regular pass is on Claude Code, Codex and Antigravity. Pass --compat to run it.`,
    );
  // A release-only backend (none today: tools/uat/scenario.mjs) runs only in a release run; otherwise Postbox starts
  // without it, so the tester can’t put an agent on it from a sheet either.
  const gate = releaseGate(scenario, { release: opt.release });
  if (gate.error) throw new Error(gate.error);
  const retired = retiredMode(scenario);
  if (retired) throw new Error(retired);
  const unknown = unknownTriggers(scenario);
  if (unknown.length) throw new Error(`This scenario names triggers that don’t exist: ${unknown.join(', ')}. See tools/uat/triggers.mjs.`);
  return { name, hosts, placement, scenario, phases, gate };
}
