// A UAT room on an issue of this repository (`- repo: main`, tools/uat/repo-room.mjs).
// tests/process/uat-repo-room.test.mjs makes the workspace with real git.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { closedTo, issueText, onIssue } from '../tools/uat/repo-room.mjs';
import { parseScenario } from '../tools/uat/scenario.mjs';

const scenario = (lines) => parseScenario(`# S\n\n${lines}\n\nText.\n\n## Phase 1: Ask\n\nAsk.\n`);

test('a room on this repository is refused without the sandbox, so its agents never have the person’s GitHub', () => {
  assert.throws(() => scenario('- repo: main'), /needs `- outside: none`/);
  assert.throws(() => scenario('- repo: some-branch\n- outside: none'), /takes “main”/);
  assert.equal(scenario('- repo: main\n- outside: none').repo, true);
  const backlog = readFileSync(new URL('./uat/e2e/scenarios/backlog.md', import.meta.url), 'utf8');
  assert.equal(parseScenario(backlog).repo, true);
});

test('its team needs an issue to work on, and no other scenario takes one', () => {
  const room = scenario('- repo: main\n- outside: none');
  assert.equal(onIssue(room, '474').issue, 474);
  for (const spec of [undefined, '', '#474', '0', '4 7']) assert.throws(() => onIssue(room, spec), /name it with --issue/, String(spec));
  const other = scenario('- outside: none');
  assert.equal(onIssue(other, undefined), other);
  assert.throws(() => onIssue(other, '474'), /only|is for a scenario/);
});

test('ISSUE.md has the comments too, in order, since they say what’s left of an old issue', () => {
  const text = issueText({ number: 7, title: 'Slow', body: 'It’s slow.\n', comments: [{ body: 'Half done.' }, { body: 'The page is left.' }] });
  assert.equal(text, '# #7 Slow\n\nIt’s slow.\n\n## Comment 1\n\nHalf done.\n\n## Comment 2\n\nThe page is left.\n');
});

test('its agents can read the run’s own checkout, and neither read nor write another or the person’s Postbox', () => {
  const [deny, allow] = closedTo('/c/run', '/home', 'worktree /c\nHEAD 1\n\nworktree /c/run\nHEAD 2\n\nworktree /other\nHEAD 3\n').split('\n').slice(-2);
  for (const path of ['/c/.git', '/c/server', '/c/run', '/other', '/home/.postbox']) assert.ok(deny.includes(`(subpath "${path}")`), path);
  assert.match(deny, /^\(deny file-read\* file-write\* /);
  assert.match(allow, /^\(allow file-read\* \(subpath "\/c\/run\/app"\)/);
  assert.doesNotMatch(allow, /write|tests|\.git/);
  assert.doesNotMatch(deny, /uat-runs|\(subpath "\/c"\)/, 'the run’s own folder is in the main clone, and stays open');
});
