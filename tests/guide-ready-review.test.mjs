// #2652: an agent called its work ready after a teammate’s review that read a subset of the changed files, and the
// integrator found four defects in it (a burndown room, 24 December 2026). Each turn tells an agent that can name another
// harness for a temporary agent to get one independent review of the whole change, there, before it hands the change over
// as finished, and to report what that review read and found. One with only its own harness gets that review from a fresh
// agent on it (the owner, 25 December 2026).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { READY_REVIEW, READY_REVIEW_OWN } from '../server/adapters/guide-ready-review.mjs';
import { HARNESSES } from '../server/child-harness.mjs';
import { BACKEND_NAMES } from '../shared/agent-facts.mjs';

const TITLE = 'Before you hand a change over as finished';
/** Two harnesses’ quota lines, as an agent with a choice of harness reads them (child-headroom.mjs). */
const HEADROOM = '- One: 5 h 10% used\n- Other: 5 h 20% used';
/** A turn’s facts for one agent. @param {object} persona @param {object} [more] */
const factsOf = (persona, more = {}) => turnFacts({ persona: { handle: 'dev', tools: ['shell'], ...persona }, handles: ['dev'], headroom: HEADROOM, ...more });

test('#2652 each harness that can start a temporary agent on another is told to get an independent review first', () => {
  for (const backend of HARNESSES) assert.ok(factsOf({ backend }).includes(READY_REVIEW), backend);
});

test('#2652 an agent with no other harness to name is told to get it from a fresh agent on its own', () => {
  for (const backend of HARNESSES) {
    const facts = factsOf({ backend }, { headroom: '' });
    assert.ok(facts.includes(READY_REVIEW_OWN), backend);
    assert.ok(!facts.includes(READY_REVIEW), backend);
  }
  assert.match(READY_REVIEW_OWN, /Otherwise start_agent: a fresh agent that didn’t write the change\./);
  assert.match(READY_REVIEW_OWN, /A teammate here who didn’t write the change and read every file it touches is that review\./);
  assert.match(READY_REVIEW_OWN, /say in your report who reviewed, what it read, and each finding with what you did about it/);
});

test('#2652 an agent with no other harness to name is never sent to another harness, or to a headroom list it doesn’t have', () => {
  assert.doesNotMatch(READY_REVIEW_OWN, /another harness|harness set to|headroom|\bharness\b/);
});

test('#2652 both texts differ only in who reviews and what the report says of the reviewer', () => {
  const rest = (/** @type {string} */ text) =>
    text.replace(/ A teammate here .*? In its task /s, ' In its task ').replace(/which harness reviewed|who reviewed/, '');
  assert.equal(rest(READY_REVIEW_OWN), rest(READY_REVIEW));
});

test('#2652 a temporary agent isn’t told, nor an agent whose harness can start none', () => {
  assert.ok(!factsOf({ backend: 'claude-code', child: true }).includes(TITLE), 'the reviewer would start a reviewer');
  assert.ok(!factsOf({ backend: 'mock' }).includes(TITLE), 'it has no start_agent');
});

test('#2652 it is wanted for work handed over as finished, and not for a change re-read whole in a minute', () => {
  for (const text of [READY_REVIEW, READY_REVIEW_OWN]) {
    assert.match(text, new RegExp(`^## ${TITLE}\n\n`));
    assert.match(text, /a pull request you label or report ready, or work you ask the person to review/);
    assert.match(text, /A change you can re-read whole in about a minute needs none: re-read it and say so\./);
    assert.doesNotMatch(text, /“done”/, 'a typo fix answered with “done” would need a review');
  }
});

test('#2652 a teammate on another harness who read every file is this review, and an approval of part isn’t', () => {
  assert.match(READY_REVIEW, /A teammate here on another harness who read every file the change touches is that review\./);
});

// The first room to read the text (25 December 2026): a teammate that had read the diffs’ hunks, not the changed files, and
// run none of the new tests wrote “reading every changed file on each PR”, and the lead labeled three changes ready on it.
test('#2652 a review counts only by its list of the files it read whole and what it ran, which the author checks', () => {
  for (const text of [READY_REVIEW, READY_REVIEW_OWN]) {
    assert.match(text, /Count a review, a teammate’s too, only when its report lists each file of the change it read whole, not only the diff/);
    assert.match(text, /with what it found there and what it ran, and check that list against the change’s files yourself/);
    assert.match(text, /An approval with no such list, or one that misses a file, isn’t this review\./);
  }
});

test('#2652 the review is of the whole change, from the change and the issue’s rules, on another harness', () => {
  assert.match(READY_REVIEW, /start_agent with harness set to another than the one that wrote the change/);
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
  assert.match(READY_REVIEW, /if none of those can run one now, leave harness out and say so\./);
});

test('#2652 it names no harness and no model: the agent chooses by the headroom its turn lists', () => {
  assert.match(READY_REVIEW, /chosen by the headroom this turn lists/);
  for (const text of [READY_REVIEW, READY_REVIEW_OWN]) {
    for (const name of [...HARNESSES, ...Object.values(BACKEND_NAMES)]) assert.ok(!text.includes(name), name);
    assert.doesNotMatch(text, /claude|gpt|gemini|codex|kiro|antigravity|opus|sonnet|haiku/i);
  }
});

test('#2652 what the person has said stays last in a turn’s facts, after the section', () => {
  const asked = { said: [{ id: 'it_1', text: 'Ship the importer.', to: ['dev'] }], left: 0 };
  const facts = factsOf({ backend: 'codex' }, { asked });
  assert.ok(facts.indexOf(TITLE) > 0 && facts.indexOf(TITLE) < facts.indexOf('Ship the importer.'));
});
