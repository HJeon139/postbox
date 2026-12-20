// Waiting for a pull request’s checks: one watched command whose end wakes the agent, not timed wakes to look (#2474). A
// lead set four wakes in 17 minutes to read a pull request’s CI, the last finding nothing new (the long room, 18 December
// 2026). The command waits a minute first, since a watch started before CI registers its checks exits at once with “no
// checks reported”, and prints only at the end, since without a terminal a watch reprints the whole table every 10 s.
// An agent that isn’t woken by its background work waits with schedule_wake { checks } instead (#1614): Postbox reads
// the checks between turns, so the wait costs no helper’s turn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentGuide, turnFacts } from '../server/adapters/guide.mjs';

const COMMAND = /`sleep 60; gh pr checks <number> --watch --fail-fast --interval 30 >\/dev\/null; gh pr checks <number>`/;

test('a Codex agent waits for checks with schedule_wake { checks }, gives other waits to a temporary agent, and times only to come back', () => {
  const g = agentGuide({ persona: { handle: 'gpt', backend: 'codex' }, session: {}, handles: ['gpt'] });
  assert.match(g, /To wait for a pull request’s checks, call schedule_wake with checks: you’re woken once, when they end\./);
  assert.match(g, /If you must wait for anything else to end, give the wait to a temporary agent\./);
  assert.match(g, /Otherwise call schedule_wake only to come back at a time, with a note to yourself, not to look again and again/);
  assert.doesNotMatch(g, /say when you’ll check/, 'which invited polling');
});

test('an agent woken by its background work runs the watch that way; every other one with a shell waits with schedule_wake { checks }', () => {
  const woken = agentGuide({ persona: { handle: 'dev', backend: 'claude-code' }, session: {}, handles: ['dev'], jobsWake: true });
  assert.match(woken, /To wait for a pull request’s checks, run /);
  assert.match(woken, COMMAND);
  assert.match(woken, /that way, rather than scheduling wakes to look: you’re woken once, when they end\./);
  for (const backend of ['codex', 'kiro-cli', 'antigravity-cli', 'claude-code']) {
    const facts = turnFacts({ persona: { handle: 'dev', tools: ['shell'], backend }, handles: ['dev'] });
    assert.match(facts, /To wait for a pull request’s checks, call schedule_wake with checks instead: Postbox wakes you once, when they end/, backend);
    assert.doesNotMatch(facts, COMMAND, backend);
  }
});
