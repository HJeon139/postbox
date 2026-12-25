// #2652: an agent called its work ready after a teammate’s review that read a subset of the changed files, and the
// integrator found four defects in it (a burndown room, 24 December 2026). Each turn tells an agent that can start a
// temporary one to get one independent review of the whole change on another harness before it calls the change ready,
// and to report what that review read and found.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { READY_REVIEW } from '../server/adapters/guide-ready-review.mjs';
import { HARNESSES } from '../server/child-harness.mjs';
import { BACKEND_NAMES } from '../shared/agent-facts.mjs';

/** A turn’s facts for one agent. @param {object} persona */
const factsOf = (persona) => turnFacts({ persona: { handle: 'dev', tools: ['shell'], ...persona }, handles: ['dev'] });

test('#2652 each harness that can start a temporary agent is told to get an independent review before “ready”', () => {
  for (const backend of HARNESSES) assert.ok(factsOf({ backend }).includes(READY_REVIEW), backend);
});

test('#2652 the review is of the whole change, from the change and the issue’s rules, on another harness', () => {
  assert.match(READY_REVIEW, /^## Before you call a change ready\n\n/);
  assert.match(READY_REVIEW, /a label that says so, “done”, or asking the person to review it/);
  assert.match(READY_REVIEW, /start_agent with harness set to one other than the harness that wrote the change/);
  assert.match(READY_REVIEW, /the issue’s own rules, not your summary of what you did/);
  assert.match(READY_REVIEW, /read every file the change touches/);
  assert.match(READY_REVIEW, /search the tree for whatever still points at anything the change removed or renamed/);
});

test('#2652 it is one review of the finished change, and one that finds nothing costs a line', () => {
  assert.match(READY_REVIEW, /one review of the finished change, not one for each commit, and a fix for what it found needs no second one/);
  assert.match(READY_REVIEW, /if it found nothing, one line says so and the work goes on/);
});

test('#2652 the report names the reviewer’s harness, what it read, and what was done about each finding', () => {
  assert.match(READY_REVIEW, /say in your report which harness reviewed, what it read, and each finding with what you did about it/);
  assert.match(READY_REVIEW, /A teammate’s approval that read part of the change isn’t this review/);
  assert.match(READY_REVIEW, /If no other harness can start one, say so instead of calling the change independently reviewed/);
});

test('#2652 it names no harness and no model: the agent chooses by headroom', () => {
  assert.match(READY_REVIEW, /chosen by headroom where this turn lists it/);
  for (const name of [...HARNESSES, ...Object.values(BACKEND_NAMES)]) assert.ok(!READY_REVIEW.includes(name), name);
  assert.doesNotMatch(READY_REVIEW, /claude|gpt|gemini|codex|kiro|antigravity|opus|sonnet|haiku/i);
});

test('#2652 a temporary agent isn’t told, nor an agent whose harness can start none', () => {
  assert.ok(!factsOf({ backend: 'claude-code', child: true }).includes('Before you call a change ready'), 'the reviewer would start a reviewer');
  assert.ok(!factsOf({ backend: 'mock' }).includes('Before you call a change ready'), 'it has no start_agent');
});
