// The long commands an agent’s parent, siblings and children run now on its computer (#2648): in the UAT rerun of #2630,
// helpers on one Mac ran `npm run check` at once, and nothing in their turns said a sibling’s was already running.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { runningNear, runningText } from '../server/agents-running.mjs';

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
  return { s: { sessions, personas } };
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
  assert.equal(runningNear(rt, rt.s.sessions.lead, NOW), '- @calm-swan: `npm run check` for 2 min\n- @ruby-raven: `npm run lint` for 1 min');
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
