// #2474 and #1614: an agent waits for a pull request’s checks with `schedule_wake { checks }`, never by polling with
// timed wakes, nor, since #2900, with a background watch command: Postbox goes on watching only what it waited for.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentGuide, turnFacts } from '../server/adapters/guide.mjs';

const COMMAND = /gh pr checks/;
const GOES_ON = /Postbox goes on watching it after that turn, and wakes you at a review or a label change, with no further call\./;

test('a Codex agent waits for checks with schedule_wake { checks }, gives other waits to a temporary agent, and times only to come back', () => {
  const g = agentGuide({ persona: { handle: 'gpt', backend: 'codex' }, session: {}, handles: ['gpt'] });
  assert.match(g, /To wait for a pull request’s checks, call schedule_wake with checks: you’re woken once, when they end\./);
  assert.match(g, GOES_ON);
  assert.match(g, /If you must wait for anything else to end, give the wait to a temporary agent\./);
  assert.match(g, /Otherwise call schedule_wake only to come back at a time, with a note to yourself, not to look again and again/);
  assert.doesNotMatch(g, /say when you’ll check/, 'which invited polling');
});

test('an agent woken by its background work, and every other one with a shell, waits for checks with schedule_wake { checks }', () => {
  const woken = agentGuide({ persona: { handle: 'dev', backend: 'claude-code' }, session: {}, handles: ['dev'], jobsWake: true });
  assert.match(
    woken,
    /To wait for a pull request’s checks, call schedule_wake with checks, not a command that watches them: you’re woken once, when they end\./,
  );
  assert.match(woken, GOES_ON);
  assert.doesNotMatch(woken, COMMAND);
  for (const backend of ['codex', 'kiro-cli', 'antigravity-cli', 'claude-code']) {
    const facts = turnFacts({ persona: { handle: 'dev', tools: ['shell'], backend }, handles: ['dev'] });
    assert.match(facts, /To wait for a pull request’s checks, call schedule_wake with checks instead: Postbox wakes you once, when they end/, backend);
    assert.match(facts, GOES_ON, backend);
    assert.doesNotMatch(facts, COMMAND, backend);
  }
});
