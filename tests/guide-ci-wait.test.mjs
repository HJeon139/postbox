// Waiting for a pull request’s checks: one watched command whose end wakes the agent, not timed wakes to look (#2474). A
// lead set four wakes in 17 minutes to read a pull request’s CI, the last finding nothing new (the long room, 18 December
// 2026). The command waits a minute first, since a watch started before CI registers its checks exits at once with “no
// checks reported”, and prints only at the end, since without a terminal a watch reprints the whole table every 10 s.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentGuide, turnFacts } from '../server/adapters/guide.mjs';

const COMMAND = /`sleep 60; gh pr checks <number> --watch --fail-fast --interval 30 >\/dev\/null; gh pr checks <number>`/;

test('a Codex agent is told to give a wait to a temporary agent, and schedule_wake is for a time, not for looking again', () => {
  const g = agentGuide({ persona: { handle: 'gpt', backend: 'codex' }, session: {}, handles: ['gpt'] });
  assert.match(g, /If you must wait for something to end, such as a pull request’s checks, give the wait to a temporary agent\./);
  assert.match(g, /Call schedule_wake only to come back at a time, with a note to yourself, not to look again and again/);
  assert.doesNotMatch(g, /say when you’ll check/, 'which invited polling');
});

test('an agent woken by its background work runs the watch that way; every other one with a shell gives it to a small helper', () => {
  const woken = agentGuide({ persona: { handle: 'dev', backend: 'claude-code' }, session: {}, handles: ['dev'], jobsWake: true });
  assert.match(woken, /To wait for a pull request’s checks, run /);
  assert.match(woken, COMMAND);
  assert.match(woken, /that way, rather than scheduling wakes to look: you’re woken once, when they end\./);
  for (const backend of ['codex', 'kiro-cli', 'antigravity-cli', 'claude-code']) {
    const facts = turnFacts({ persona: { handle: 'dev', tools: ['shell'], backend }, handles: ['dev'] });
    assert.match(facts, /To wait for a pull request’s checks, that command is /, backend);
    assert.match(facts, COMMAND, backend);
  }
});
