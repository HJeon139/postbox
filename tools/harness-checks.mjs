// Live harness checks: each function of Postbox a harness carries its own way, done once by a real agent on Claude Code,
// Codex and Antigravity, and read from what Postbox recorded (tests/uat/e2e/README.md, “Live harness checks”). They cost
// real usage, little of it: about 25 short turns a harness on its low tier model, and no tester. So they’re opt-in, and
// never run in npm run check or CI.
//
//   node tools/harness-checks.mjs [claude-code] [codex] [antigravity-cli] [--checks subagent,stop] [--model <model>] [--port 4950]
//
// With no harness named it runs all three, side by side, each in a process of its own. The table, each result and the
// harnesses’ raw streams go to uat-runs/<time>-harness-checks. Exits 1 if anything is broken, and 2 if nothing is but a
// check showed nothing: its agent never tried.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CHECKS } from './harness/checks.mjs';
import { HARNESSES, openRoom } from './harness/room.mjs';
import { exitOf, judge, table } from './harness/verdict.mjs';
import { gitInfo, runsRoot } from './uat/runs.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: { checks: { type: 'string' }, model: { type: 'string' }, port: { type: 'string', default: '4950' }, into: { type: 'string' } },
});
const asked = positionals.length ? positionals : Object.keys(HARNESSES);
const ids = opt.checks?.split(',') ?? CHECKS.map((c) => c.id);
const unknown = [...asked.filter((h) => !Object.hasOwn(HARNESSES, h)), ...ids.filter((id) => !CHECKS.some((c) => c.id === id))];
if (unknown.length) {
  console.error(
    `No harness or check is called ${unknown.join(', ')}. Harnesses: ${Object.keys(HARNESSES).join(', ')}. Checks: ${CHECKS.map((c) => c.id).join(', ')}.`,
  );
  process.exit(2);
}
const checks = CHECKS.filter((c) => ids.includes(c.id));

/** Runs `stop` when the command is stopped, with Ctrl-C or a signal. @param {() => void} stop */
const onStop = (stop) => {
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, stop);
};

/** One harness’s checks, one after another, in this process. @param {keyof typeof HARNESSES} harness @param {string} dir */
async function checkOne(harness, dir) {
  const results = [];
  /** @type {Promise<void> | undefined} */
  let closing;
  // Its agents run in process groups of their own, which no Ctrl-C reaches: Postbox stops them as it closes. Before the
  // room is made, so a stop while Postbox is still starting waits for it, then closes it, temp folder and all.
  onStop(() => {
    closing ??= opening.then((room) => room.close()).finally(() => process.exit(130));
  });
  const opening = openRoom({ harness, model: opt.model, port: Number(opt.port), dir });
  const room = await opening;
  if (closing) return closing;
  try {
    for (const check of checks) {
      const r = await judge(check, room);
      results.push(r);
      console.log(`${HARNESSES[harness].name} ${r.check}: ${r.verdict}${r.why ? ` (${r.why})` : ''}${r.seconds ? `, ${r.seconds} s` : ''}`);
    }
  } finally {
    writeFileSync(join(dir, `${harness}.json`), `${JSON.stringify(results, null, 2)}\n`);
    await (closing ?? room.close());
  }
}

/** Every harness asked for, side by side: each starts a Postbox, which has its process to itself. @param {string} dir */
async function checkAll(dir) {
  const { commit } = gitInfo(ROOT); // before the run: the checkout can move while it goes on
  const self = fileURLToPath(import.meta.url);
  /** @type {import('node:child_process').ChildProcess[]} */
  const running = [];
  onStop(() => {
    for (const child of running) child.kill();
  });
  const run = (/** @type {string} */ harness, /** @type {number} */ i) =>
    new Promise((done) => {
      const args = [self, harness, '--into', dir, '--port', String(Number(opt.port) + i), '--checks', ids.join(',')];
      const child = spawn(process.execPath, opt.model ? [...args, '--model', opt.model] : args, { stdio: 'inherit' });
      running.push(child.on('close', done));
    });
  await Promise.all(asked.map(run));
  const read = (/** @type {string} */ h) => {
    try {
      return JSON.parse(readFileSync(join(dir, `${h}.json`), 'utf8'));
    } catch {
      return []; // it never started: its own error is above
    }
  };
  const results = asked.flatMap(read);
  const report = `# Live harness checks\n\nCommit ${commit}.\n\n${table(results, HARNESSES, CHECKS)}\n`;
  writeFileSync(join(dir, 'report.md'), report);
  writeFileSync(join(dir, 'results.json'), `${JSON.stringify({ commit, results }, null, 2)}\n`);
  console.log(`\n${report}\n${dir}`);
  return results.length === asked.length * checks.length ? exitOf(results) : 1;
}

if (opt.into) {
  await checkOne(/** @type {keyof typeof HARNESSES} */ (asked[0]), opt.into);
  process.exit(0);
}
const dir = join(runsRoot({ root: ROOT }), `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-harness-checks`);
mkdirSync(dir, { recursive: true });
process.exitCode = await checkAll(dir);
