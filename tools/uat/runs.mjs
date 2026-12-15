// Where UAT runs are kept, and the small record of each one (run.json) that the stats read (tools/uat-stats.mjs).
//
// Runs go to one folder that outlives worktrees: POSTBOX_UAT_RUNS if set, otherwise uat-runs/ in the main checkout.
// The wave 1 and 2 runs were written inside their worktrees and deleted with them, so what they found couldn’t be
// counted again.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { agentsSpent, dollarStreams, uncosted } from './cost.mjs';
import { pictureRecord } from './picture-choice.mjs';
import { kiroCredits } from './room-checks-backends.mjs';
import { isTargeted, parseScenario } from './scenario.mjs';
import { agentsTokens } from './tokens.mjs';

/**
 * The folder runs are written to: POSTBOX_UAT_RUNS, else uat-runs/ beside the main checkout’s .git (found through git’s
 * common dir, which a worktree shares with it), else uat-runs/ in this repo.
 * @param {{ root: string, env?: Record<string, string|undefined>, git?: (args: string[], cwd: string) => string|null }} opts
 */
export function runsRoot({ root, env = process.env, git = gitOut }) {
  if (env.POSTBOX_UAT_RUNS) return resolve(env.POSTBOX_UAT_RUNS);
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], root);
  if (common && isAbsolute(common)) return join(dirname(common), 'uat-runs');
  return join(root, 'uat-runs');
}

/**
 * The checkout’s main clone: itself, or for a worktree the clone it shares its repository with, from git’s common dir,
 * as runsRoot finds it. @param {{ root: string, git?: typeof gitOut }} o
 */
export function mainCheckout({ root, git = gitOut }) {
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], root);
  return common && isAbsolute(common) ? dirname(common) : root;
}

/** A git command’s output, trimmed, or null if it failed. */
function gitOut(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() || null : null;
}

/** The branch and commit a run is on. @param {string} root @param {typeof gitOut} [git] */
export const gitInfo = (root, git = gitOut) => ({ branch: git(['rev-parse', '--abbrev-ref', 'HEAD'], root), commit: git(['rev-parse', 'HEAD'], root) });

/**
 * Writes JSON atomically: a temporary file beside it, then a rename, so a reader never sees half a file.
 * @param {string} file  @param {unknown} value
 */
export function writeJsonAtomic(file, value) {
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, file);
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * The model the agents ran on, from their streams’ init events (what Claude Code says it ran), so a refit can tell
 * runs on Haiku from runs on the personas’ own models. Null when no stream says.
 * @param {{ events: any[] }[]} streams
 * @returns {string|null}
 */
export function streamModel(streams) {
  /** @type {Map<string, number>} */
  const n = new Map();
  for (const s of streams ?? []) {
    const m = s.events?.find((e) => e?.type === 'system' && e.subtype === 'init' && typeof e.model === 'string')?.model;
    if (m) n.set(m, (n.get(m) ?? 0) + 1);
  }
  if (!n.size) return null;
  return [...n.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([m]) => m)
    .join('+');
}

/** Each of a run’s Claude Code streams, cut to its init line and its turns’ cost. @param {string} folder */
function streamInits(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => {
      const text = readFileSync(join(folder, f), 'utf8');
      const line = text.split('\n').find((l) => l.includes('"subtype":"init"'));
      let init = null;
      try {
        init = line ? JSON.parse(line) : null;
      } catch {}
      const cost = [...text.matchAll(/"type":"result"[^\n]*?"total_cost_usd":(\d+(?:\.\d+)?)/g)].reduce((a, m) => a + Number(m[1]), 0);
      return { events: init ? [init] : [], cost };
    });
}

/**
 * What a run’s report says about its length and cost: “Run on …, 26 min, 15 steps. Usage: agents $28.59, tester $1.50.”
 * Reports now give usage in tokens (tools/uat/tokens.mjs), and the run’s run.json has both.
 * @param {string} md
 */
export function reportFacts(md) {
  const N = String.raw`(\d+(?:\.\d+)?)`;
  // The usage line as it was written in dollars (an older report’s names the Agent SDK beside Claude Code,
  // from when Postbox had that backend): Kiro’s credits come inside the note on harnesses that report no
  // cost, or after “and”, with Antigravity’s tokens after them.
  const kiro = String.raw`${N} Kiro credits`;
  const alone = String.raw`(?: on Claude Code(?: and the Agent SDK)? alone \((?:[^)]*?${kiro})?[^)]*\))?`;
  const usage = String.raw`Usage: agents \$${N}${alone}(?: and ${kiro})?(?: and [\d,]+ Antigravity tokens)?, tester \$${N}`;
  const m = new RegExp(String.raw`Run on [^,]*, (?:(\d+) min, )?(\d+) steps[^.]*\.(?: ${usage})?`).exec(md ?? '');
  const credits = m?.[4] ?? m?.[5];
  // The runner’s “Agents: @critic claude-haiku-5-5, low effort; …” line, read for its first agent.
  const ran = /Agents: @[\w-]+ (its default model|[\w.:+-]+)(?:, (\w+) effort)?/.exec(md ?? '');
  return {
    minutes: m?.[1] ? Number(m[1]) : null,
    steps: m ? Number(m[2]) : null,
    agentsUsd: m?.[3] ? Number(m[3]) : null,
    kiroCredits: credits ? Number(credits) : null,
    testerUsd: m?.[6] ? Number(m[6]) : null,
    agentModel: ran && ran[1] !== 'its default model' ? ran[1] : null,
    agentEffort: ran?.[2] ?? null,
  };
}

/**
 * A live run’s record, for run.json: what a refit reads without parsing the report. The agents’ model is what their
 * streams say they ran, or the runner’s --agent-model where there is one; their effort is what they were seeded with
 * (facts.agentEffort: one level, several joined by “/”, or null for the backend’s default), else the runner’s --agent-effort.
 * @param {{ root: string, dir: string, scenario: any, name: string, opt: Record<string, unknown>, started: number, steps: number, cap: number, startPhase?: number, phases?: number[]|null,
 *   tester: { spent: number, tokens?: number|null }, facts: any, coverage: any[], workspace?: string|null, now?: number, git?: (args: string[], cwd: string) => string|null }} r
 */
export function runRecord({
  root,
  dir,
  scenario,
  name,
  opt,
  started,
  steps,
  cap,
  startPhase = 1,
  phases = null,
  tester,
  facts,
  coverage,
  workspace = null,
  now = Date.now(),
  git = gitOut,
}) {
  const agents = agentsSpent(dollarStreams(facts));
  const credits = kiroCredits(facts.kiroStreams ?? []);
  const others = uncosted(facts);
  const flag = (k) => (typeof opt[k] === 'string' && opt[k] ? /** @type {string} */ (opt[k]) : null);
  return {
    run: basename(dir),
    scenario: name,
    title: scenario.title,
    kind: isTargeted(scenario) ? 'targeted' : 'exploratory',
    ...gitInfo(root, git),
    agents: { model: streamModel(dollarStreams(facts)) ?? flag('agent-model'), effort: 'agentEffort' in facts ? facts.agentEffort : flag('agent-effort') },
    // `agents` above is Claude’s streams alone, so each agent’s own backend, and the model the scenario gives it there.
    backends: agentBackends(scenario),
    testerModel: flag('tester-model'),
    steps,
    stepCap: cap,
    startPhase,
    // The phases a --phases run played (tools/uat/phases.mjs), so a recheck reads the scenario as it played it.
    ...(phases ? { phases } : {}),
    minutes: Math.round((now - started) / 60000),
    // The run’s bound on turns and wall time (tools/uat/run-bound.mjs), and whether it stopped at it.
    ...(facts.bound ? { bound: facts.bound } : {}),
    // Where the agents worked, outside the checkout (#885), which a recheck reads their commands against (workspaceOf).
    ...(workspace ? { workspace } : {}),
    // `noCostFrom`: the harnesses the run had turns on whose cost isn’t in `agents`, since they report none.
    cost: {
      agents: Math.round(agents * 100) / 100,
      tester: Math.round((tester.spent ?? 0) * 100) / 100,
      // What the report’s usage line gives, from the same streams (#1697).
      kiroCredits: credits ? Number(credits.toFixed(2)) : null,
      ...(others.length ? { noCostFrom: others } : {}),
    },
    tokens: { agents: agentsTokens(facts).total, tester: tester.tokens ?? null },
    coverage,
    ...(facts.timing ? { timing: facts.timing } : {}),
    // Whether the agent drew, when and what, for a judged run (#983).
    ...pictureRecord(scenario, dir),
    // #995: the first picture and what it was meant to say, for the side-by-side judge, and what the intent judge spent.
    ...(facts.firstPicture ? { firstPicture: facts.firstPicture, pictureJudges: facts.pictureJudges } : {}),
  };
}

/** `{ developer: 'codex:gpt-6-luna', critic: 'claude-code' }`. @param {{ agents?: string[], backends?: Record<string, { backend: string, model: string|null }> }} scenario */
const agentBackends = ({ agents = [], backends = {} }) =>
  Object.fromEntries(
    [...new Set([...agents, ...Object.keys(backends)])].map((h) => [h, [backends[h]?.backend ?? 'claude-code', backends[h]?.model].filter(Boolean).join(':')]),
  );

/** A run folder’s scenario name: from its run.json, else its name after the time (2026-10-23T04-30-34-p0 → p0). */
const scenarioOfDir = (dir) => basename(dir).replace(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-/, '');

/** What a run’s agents ran on: Claude’s model and effort, and each agent’s backend where the run recorded it. @param {any} saved @param {any} rep @param {any[]} inits */
const savedAgents = (saved, rep, inits) => ({
  agents: {
    model: saved.agents?.model ?? rep.agentModel ?? streamModel(inits) ?? null,
    effort: saved.agents?.effort ?? rep.agentEffort ?? null,
  },
  ...(saved.backends ? { backends: saved.backends } : {}),
});

/**
 * A run’s record: its run.json, filled in from its report, findings and streams where run.json is missing or older,
 * so runs from before run.json are counted too. Null for a folder with no findings.json (a run that didn’t finish).
 * @param {string} dir  @param {{ scenarios?: string }} [opts]  the scenarios folder, to tell targeted runs from exploratory ones
 */
export function readRun(dir, { scenarios } = {}) {
  if (!existsSync(join(dir, 'findings.json'))) return null;
  const findings = readJson(join(dir, 'findings.json'));
  // A findings.json that doesn’t parse isn’t an unfinished run: say so, rather than count it as one.
  if (!findings) throw new Error(`${join(dir, 'findings.json')} doesn’t parse.`);
  const saved = readJson(join(dir, 'run.json')) ?? {};
  const report = existsSync(join(dir, 'report.md')) ? readFileSync(join(dir, 'report.md'), 'utf8') : '';
  const rep = reportFacts(report);
  const name = saved.scenario ?? scenarioOfDir(dir);
  let kind = saved.kind ?? null;
  if (!kind && scenarios && existsSync(join(scenarios, `${name}.md`))) {
    kind = isTargeted(parseScenario(readFileSync(join(scenarios, `${name}.md`), 'utf8'))) ? 'targeted' : 'exploratory';
  }
  const inits = saved.agents?.model ? [] : streamInits(join(dir, 'streams'));
  const agentsUsd = saved.cost?.agents ?? rep.agentsUsd ?? (inits.length ? inits.reduce((a, s) => a + s.cost, 0) : null);
  const testerUsd = saved.cost?.tester ?? rep.testerUsd ?? findings.testerSpent ?? null;
  return {
    dir,
    run: basename(dir),
    scenario: name,
    title: saved.title ?? null,
    kind: kind ?? 'exploratory',
    branch: saved.branch ?? null,
    commit: saved.commit ?? null,
    ...savedAgents(saved, rep, inits),
    testerModel: saved.testerModel ?? null,
    steps: saved.steps ?? rep.steps ?? (Array.isArray(findings.timeline) ? findings.timeline.length : 0),
    // What the run played (--phases, --phase, its step cap): a recheck checks only those, and rewrites run.json from
    // this record, so a field left out here would be lost from the run too.
    stepCap: saved.stepCap ?? null,
    startPhase: saved.startPhase ?? null,
    phases: saved.phases ?? null,
    minutes: saved.minutes ?? rep.minutes ?? null,
    cost: { agents: agentsUsd, tester: testerUsd, kiroCredits: saved.cost?.kiroCredits ?? rep.kiroCredits ?? null },
    // Null for a run from before reports gave tokens.
    tokens: saved.tokens ?? null,
    coverage: saved.coverage ?? findings.coverage ?? null,
    findings: Array.isArray(findings.findings) ? findings.findings : [],
    // The run’s budget (tools/uat/budget.mjs), when it had --max-cost.
    budget: saved.budget ?? null,
    // The run’s bound (tools/uat/run-bound.mjs): where it stopped at it, which a recheck keeps.
    bound: saved.bound ?? null,
    // Where the run’s time went (tools/uat/timing.mjs): only a live run measures it, so a recheck keeps it.
    timing: saved.timing ?? null,
    // Where the agents worked (#885): a recheck reads their commands against it, and keeps it in the run.json it writes.
    ...(saved.workspace ? { workspace: saved.workspace } : {}),
    // Whether the agent drew first (#983), and its first picture (#995): only a live run
    // or tools/uat-pairs.mjs records them, so a recheck keeps them.
    ...(saved.picture ? { picture: saved.picture } : {}),
    ...(saved.firstPicture ? { firstPicture: saved.firstPicture, pictureJudges: saved.pictureJudges ?? null } : {}),
  };
}

/**
 * Every finished run under these folders, oldest first, once each: a run copied to two places counts once.
 * @param {string[]} roots  @param {{ scenarios?: string }} [opts]
 */
export function readRuns(roots, opts = {}) {
  /** @type {Map<string, any>} */
  const out = new Map();
  /** @type {Set<string>} */
  const unfinished = new Set();
  /** @type {string[]} */
  const unreadable = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const name of readdirSync(root).sort()) {
      const dir = join(root, name);
      if (!statSync(dir).isDirectory() || out.has(name)) continue;
      let r = null;
      try {
        r = readRun(dir, opts);
      } catch (e) {
        unreadable.push(e.message);
        continue;
      }
      if (r) {
        out.set(name, r);
        unfinished.delete(name);
      } else unfinished.add(name);
    }
  }
  return { runs: [...out.values()].sort((a, b) => a.run.localeCompare(b.run)), unfinished: unfinished.size, unreadable };
}
