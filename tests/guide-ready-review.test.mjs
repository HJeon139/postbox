// #2652: an agent called its work ready after a teammate’s review that read a subset of the changed files, and the
// integrator found four defects in it (a burndown room, 24 December 2026). Each turn tells an agent with a change to hand
// over to get one independent review of the whole change first, on another harness where it can name one, and to report
// what that review read and found. One with only its own harness gets it from a fresh agent there (the owner, 25
// December 2026).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { READY_REVIEW, READY_REVIEW_OWN } from '../server/adapters/guide-ready-review.mjs';
import { HARNESSES } from '../server/child-harness.mjs';
import { BACKEND_NAMES } from '../shared/agent-facts.mjs';
import { gitRepositoryAt } from './git-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const TITLE = 'Before you hand a change over as finished';
const BOTH = [READY_REVIEW, READY_REVIEW_OWN];
/** Two harnesses’ quota lines, as an agent with a choice of harness reads them (child-headroom.mjs). */
const HEADROOM = '- One: 5 h 10% used\n- Other: 5 h 20% used';
/** A project in a git repository, where an agent has a change to hand over. */
const project = { name: 'P', folder: tempDir('ready-review-') };
gitRepositoryAt(project.folder);
/** A turn’s facts for one agent there. @param {object} persona @param {object} [more] */
const factsOf = (persona, more = {}) =>
  turnFacts({ persona: { handle: 'dev', tools: ['shell'], ...persona }, handles: ['dev'], project, headroom: HEADROOM, ...more });

test('#2652 each harness that can start a temporary agent on another is told to get an independent review there', () => {
  for (const backend of HARNESSES) assert.ok(factsOf({ backend }).includes(READY_REVIEW), backend);
  assert.match(READY_REVIEW, /on another harness: a teammate here, or start_agent with harness set, chosen by the headroom this turn lists/);
  assert.match(READY_REVIEW, /if none of the others can run one now, leave harness out and say so/);
  assert.match(READY_REVIEW, /Then report who reviewed and on which harness, what it read, and each finding with what you did/);
});

test('#2652 an agent with no other harness to name is told to get it from a fresh agent on its own', () => {
  for (const backend of HARNESSES) {
    const facts = factsOf({ backend }, { headroom: '' });
    assert.ok(facts.includes(READY_REVIEW_OWN), backend);
    assert.ok(!facts.includes(READY_REVIEW), backend);
  }
  assert.match(READY_REVIEW_OWN, /from an agent that didn’t write it: a teammate here, or a fresh one from start_agent\./);
  assert.match(READY_REVIEW_OWN, /Then report who reviewed, what it read, and each finding with what you did/);
});

test('#2652 an agent with no other harness to name is never sent to another harness, or to a headroom list it doesn’t have', () => {
  assert.doesNotMatch(READY_REVIEW_OWN, /harness|headroom/);
});

test('#2652 both texts differ only in who reviews and what the report says of the reviewer', () => {
  const rest = (/** @type {string} */ text) => text.replace(/didn’t write it.*? Give it /s, 'didn’t write it. Give it ').replace(' and on which harness', '');
  assert.equal(rest(READY_REVIEW), rest(READY_REVIEW_OWN));
});

test('#2652 an agent with no change to hand over isn’t told: no shell, or a project outside a git repository', () => {
  assert.ok(!factsOf({ backend: 'codex', tools: [] }).includes(TITLE), 'its shell is off');
  assert.ok(!factsOf({ backend: 'codex' }, { project: { name: 'P', folder: tempDir('ready-review-plain-') } }).includes(TITLE), 'no repository');
  assert.ok(!factsOf({ backend: 'codex' }, { project: { name: 'P' } }).includes(TITLE), 'no folder');
  // Hosted Postbox keeps no project folder on the server, and an agent’s own folder isn’t checked without one.
  assert.ok(
    !factsOf({ backend: 'codex', remote: { hostId: 'h1' } }, { project: { name: 'P', hostFolders: { h1: project.folder } } }).includes(TITLE),
    'hosted',
  );
  assert.ok(!factsOf({ backend: 'codex', folder: project.folder }, { project: { name: 'P' } }).includes(TITLE), 'agent folder without project folder');
  assert.ok(!factsOf({ backend: 'codex', folder: project.folder }, { project: null }).includes(TITLE), 'agent folder with no project');
});

test('#2652 a temporary agent isn’t told, nor an agent whose harness can start none', () => {
  assert.ok(!factsOf({ backend: 'claude-code', child: true }).includes(TITLE), 'the reviewer would start a reviewer');
  assert.ok(!factsOf({ backend: 'mock' }).includes(TITLE), 'it has no start_agent');
});

test('#2652 it is wanted for work handed over as finished, and not for a change re-read whole in a minute', () => {
  for (const text of BOTH) {
    assert.match(text, new RegExp(`^## ${TITLE}\n\n`));
    assert.match(text, /Before you label or report a pull request ready, or ask the person to review work, get one review of the whole change/);
    assert.match(text, /A change you can re-read whole in about a minute needs none: re-read it and say so\.$/);
    assert.doesNotMatch(text, /“done”/, 'a typo fix answered with “done” would need a review');
  }
});

test('#2652 the author asks the reviewer to start from the change and the issue’s rules, read each file whole and search for what pointed at it', () => {
  for (const text of BOTH) {
    assert.match(text, /from an agent that didn’t write it/);
    assert.match(text, /Give it the change and the issue’s rules, not your summary\./);
    assert.match(text, /Ask it to read each changed file whole, not only the diff, search the tree for what still points at anything removed or renamed/);
  }
});

// The same room, on reviews that did list every file: three changes they passed were sent back by the integrator. Two
// fixes did what their issue said and made an ordinary case worse than main, and a move of comments into the design docs
// carried three sentences that were false against the code.
test('#2652 the author asks the reviewer what the change does beside its claim: the nearest ordinary cases, and each added or moved claim', () => {
  for (const text of BOTH) {
    assert.match(text, /compare the nearest ordinary cases with the base/);
    assert.match(text, /check each claim the change adds or moves against the code/);
  }
});

// The first room to read the text (25 December 2026): a teammate that had read the diffs’ hunks, not the changed files, and
// run none of the new tests wrote “reading every changed file on each PR”, and the lead labeled three changes ready on it.
test('#2652 a review counts only by its list of the files it read and what it ran, which the author asks for and checks', () => {
  for (const text of BOTH) {
    assert.match(text, /and list each file with what it found and what it ran\./);
    assert.match(text, /Count a review, a teammate’s too, only by that list, checked against the change’s files\./);
  }
});

test('#2652 it is one review of the finished change, and one that finds nothing costs a line', () => {
  for (const text of BOTH) {
    assert.match(text, /One review of the finished change, not one per commit or after a fix\./);
    assert.match(text, /if it found nothing, one line\./);
  }
});

test('#2652 it names no harness and no model: the agent chooses', () => {
  for (const text of BOTH) {
    for (const name of [...HARNESSES, ...Object.values(BACKEND_NAMES)]) assert.ok(!text.includes(name), name);
    assert.doesNotMatch(text, /claude|gpt|gemini|codex|kiro|antigravity|opus|sonnet|haiku/i);
  }
});

test('#2652 what the person has said stays last in a turn’s facts, after the section', () => {
  const asked = { said: [{ id: 'it_1', text: 'Ship the importer.', to: ['dev'] }], left: 0 };
  const facts = factsOf({ backend: 'codex' }, { asked });
  assert.ok(facts.indexOf(TITLE) > 0 && facts.indexOf(TITLE) < facts.indexOf('Ship the importer.'));
});
