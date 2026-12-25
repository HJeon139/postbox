// The long commands an agent’s parent, siblings and children run now on its computer (#2648): in the UAT rerun of #2630,
// helpers on one Mac ran `npm run check` at once, and nothing in their turns said a sibling’s was already running.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCodexMapper } from '../server/adapters/codex.mjs';
import { turnFacts } from '../server/adapters/guide.mjs';
import { commandEnded, commandStarted, runningNear, runningSection, runningText, tellRunning } from '../server/agents-running.mjs';

const MIN = 60_000;
const NOW = 1_800_000_000_000;

/**
 * A runtime with only what runningNear reads: each session and its persona, as published.
 * @param {{ id: string, handle: string, child?: any, remote?: any, jobs?: any[] }[]} agents
 */
function fakeRt(agents) {
  const sessions = Object.fromEntries(agents.map((a) => [a.id, { id: a.id, handle: a.handle, personaId: `p-${a.id}`, jobs: a.jobs ?? [] }]));
  const personas = Object.fromEntries(
    agents.map((a) => [`p-${a.id}`, { id: `p-${a.id}`, handle: a.handle, remote: a.remote ?? null, ...(a.child ? { child: a.child } : {}) }]),
  );
  return { s: { sessions, personas }, turns: new Map() };
}

const job = (/** @type {string} */ command, /** @type {number} */ minutes, state = 'running') => ({
  id: `b${minutes}`,
  command,
  state,
  startedAt: NOW - minutes * MIN,
});

/** A lead and three helpers it started; one helper of theirs started one of its own. */
const room = (/** @type {Record<string, any[]>} */ jobs) =>
  fakeRt([
    { id: 'lead', handle: 'lead', jobs: jobs.lead },
    { id: 'a', handle: 'calm-swan', child: { parent: 'p-lead', by: 'lead' }, jobs: jobs.a },
    { id: 'b', handle: 'ruby-raven', child: { parent: 'p-lead', by: 'lead' }, jobs: jobs.b },
    { id: 'c', handle: 'far-heron', child: { parent: 'p-lead', by: 'lead' }, remote: { hostId: 'h1' }, jobs: jobs.c },
    { id: 'other', handle: 'stranger', jobs: jobs.other },
  ]);

test('#2648 a helper sees the long command a sibling runs now, with its start and nothing else', () => {
  const rt = room({
    a: [job('cd /Users/me/postbox/worktrees/calm-swan && env -u BASE_SHA npm run check > /tmp/check.txt 2>&1', 12)],
    b: [job('npm run check', 3)],
    c: [job('npm run check', 5)],
    other: [job('npm test', 7)],
  });
  const text = runningNear(rt, rt.s.sessions.b, NOW);
  // Its own run and a stranger’s are left out, and so is a sibling on another computer.
  assert.equal(text, '- @calm-swan: `env -u BASE_SHA npm run check > /tmp/check.txt 2>&1` for 12 min');
});

test('#2648 a parent sees its children’s, and a child its parent’s', () => {
  const rt = room({ lead: [job('npm run test:browser', 61)], a: [job('npm run check', 2)], b: [job('npm run lint', 0)] });
  assert.equal(runningNear(rt, rt.s.sessions.lead, NOW), '- @calm-swan: `npm run check` for 2 min\n- @ruby-raven: `npm run lint` for under a minute');
  assert.match(runningNear(rt, rt.s.sessions.a, NOW), /^- @lead: `npm run test:browser` for 1 h$/m);
});

test('#2648 nothing shows when none of them runs a long command', () => {
  const rt = room({ a: [job('npm run check', 9, 'done')], other: [job('npm test', 4)] });
  assert.equal(runningNear(rt, rt.s.sessions.b, NOW), '');
  const facts = (/** @type {string} */ lines) =>
    turnFacts({ persona: { handle: 'ruby-raven', backend: 'claude-code', child: {} }, handles: [], session: null, running: runningText(lines) });
  assert.doesNotMatch(facts(''), /Running now/);
  assert.match(facts('- @calm-swan: `npm run check` for 2 min'), /## Running now on this computer\n\n[^\n]+\n- @calm-swan: `npm run check` for 2 min/);
});

test('#2648 a Codex helper’s command that holds its turn shows once it has run a minute, and goes when it ends', () => {
  const rt = room({});
  const turn = {};
  rt.turns.set('a', turn);
  // The same calls turn-context.mjs makes, fed by Codex’s own events as its mapper reads them.
  const mapper = createCodexMapper({
    activity: (/** @type {any} */ e) => commandEnded(turn, e.id, e.state, e.job),
    toolUse: (/** @type {any} */ u) => commandStarted(turn, u),
    status: () => {},
    text: () => {},
    state: {},
  });
  const item = { id: 'cmd_1', type: 'commandExecution', command: 'npm run check' };
  mapper.push({ method: 'item/started', params: { item } });
  const b = rt.s.sessions.b;
  assert.equal(runningNear(rt, b), '', 'not yet a minute');
  assert.equal(runningNear(rt, b, Date.now() + 3 * MIN), '- @calm-swan: `npm run check` for 3 min');
  mapper.push({ method: 'item/completed', params: { item: { ...item, status: 'completed', exitCode: 0, aggregatedOutput: '' } } });
  assert.equal(runningNear(rt, b, Date.now() + 3 * MIN), '');
});

test('#2648 a shell call sent to the background is its job’s to show, and a subagent’s isn’t the agent’s', () => {
  const turn = {};
  // A call sent to the background answers at once, so it doesn’t set off the tell: a word could land after the turn’s end.
  assert.equal(commandStarted(turn, { id: 't1', name: 'Bash', input: { command: 'npm run check', run_in_background: true } }), false);
  assert.equal(commandStarted(turn, { id: 't2', name: 'Bash', input: { command: 'npm test' }, who: 'Explore' }), false);
  assert.equal(commandStarted(turn, { id: 't3', name: 'Read', input: { file_path: 'a.mjs' } }), false);
  // A tool of another kind can take a command too; it isn’t the shell.
  assert.equal(commandStarted(turn, { id: 't4', name: 'Task', input: { command: 'npm run check' } }), false);
  assert.equal(turn.commands, undefined);
});

test('#2648 a call still running stays as it prints, and one that goes on as a job is left to the job’s record', () => {
  const turn = /** @type {any} */ ({});
  commandStarted(turn, { id: 't1', name: 'Bash', input: { command: 'npm run check' } });
  commandEnded(turn, 't1', 'running');
  assert.equal(turn.commands.size, 1, 'printing, it still runs');
  commandEnded(turn, 't1', 'running', 'b1');
  assert.equal(turn.commands.size, 0, 'its job shows it, so it isn’t listed twice');
});

test('#2648 a command is shown in a line of at most 100 characters, with no token or password and no backtick', () => {
  const long = `npx playwright test ${'tests/browser/some-spec.spec.mjs '.repeat(5)}`;
  const rt = room({
    a: [
      job("cd /w && GH_TOKEN=s3cr3t API_KEY='a b' npm run check\nnpm run lint", 2),
      // Split, so the privacy scan doesn’t take it for an address.
      job(`git push https://me:hunter2${'@'}github.com/o/r.git && echo \`date\``, 3),
      job(long, 4),
    ],
  });
  const lines = runningNear(rt, rt.s.sessions.b, NOW).split('\n');
  assert.equal(lines[0], '- @calm-swan: `npm run check` for 2 min');
  assert.equal(lines[1], "- @calm-swan: `git push https://…@github.com/o/r.git && echo 'date'` for 3 min");
  assert.equal(lines[2], `- @calm-swan: \`${long.slice(0, 99)}…\` for 4 min`);
  assert.doesNotMatch(lines.join('\n'), /s3cr3t|hunter2/);
});

test('#2648 a command that mostly waits, such as a loop polling GitHub, isn’t listed: it takes no processor', () => {
  const poll = 'for i in $(seq 1 40); do h=$(gh pr view 2649 --json headRefOid -q .headRefOid); [ "$h" = x ] && break; sleep 30; done';
  const rt = room({ a: [job(poll, 3), job('gh pr checks 2658 --watch --interval 60', 4), job('watch -n 5 git status', 5), job('npm run check', 2)] });
  assert.equal(runningNear(rt, rt.s.sessions.b, NOW), '- @calm-swan: `npm run check` for 2 min');
  // A sleep outside a loop doesn’t make a wait, nor a loop that doesn’t sleep.
  const work = room({ a: [job('npm run check && sleep 1', 2), job('for f in a b; do npm test -- $f; done', 3)] });
  assert.equal(
    runningNear(work, work.s.sessions.b, NOW),
    '- @calm-swan: `npm run check && sleep 1` for 2 min\n- @calm-swan: `for f in a b; do npm test -- $f; done` for 3 min',
  );
  // A word that only contains one isn’t a wait.
  const words = room({ a: [job('npm run nosleep -- --nowatch x', 2)] });
  assert.equal(runningNear(words, words.s.sessions.b, NOW), '- @calm-swan: `npm run nosleep -- --nowatch x` for 2 min');
});

test('#2648 a running turn is told, as its agent starts a shell call, of a long command started since, once', () => {
  const rt = room({ lead: [job('npm run test:browser', 5)] });
  /** @type {string[]} */
  const said = [];
  const turn = /** @type {any} */ ({ sessionId: 'b', say: (/** @type {string} */ t) => said.push(t) });
  // Its turn’s start listed the lead’s, so it isn’t told again.
  assert.match(runningSection(rt, rt.s.sessions.b, turn, NOW), /- @lead: `npm run test:browser` for 5 min/);
  tellRunning(rt, turn, NOW);
  assert.deepEqual(said, []);
  rt.s.sessions.a.jobs.push(job('npm run check', 2));
  tellRunning(rt, turn, NOW);
  tellRunning(rt, turn, NOW + MIN);
  assert.equal(said.length, 1, 'once for each command');
  assert.match(said[0], /^\[Postbox\] Agents you work with[^\n]+:\n- @lead: `npm run test:browser` for 5 min\n- @calm-swan: `npm run check` for 2 min$/);
  // Where its harness takes no word mid-turn, the turn’s start is all it reads.
  assert.doesNotThrow(() => tellRunning(rt, { sessionId: 'b' }, NOW));
});
