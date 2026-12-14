// A UAT room on an issue of this repository (`- repo: main`, tools/uat/repo-room.mjs).
// tests/process/uat-repo-room.test.mjs makes the workspace with real git.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PROFILE, profileFor } from '../tools/uat/offline-launcher.mjs';
import { outsideEnv } from '../tools/uat/offline-run.mjs';
import { closedTo, issueText, onIssue } from '../tools/uat/repo-room.mjs';
import { parseScenario } from '../tools/uat/scenario.mjs';
import { seedProject } from '../tools/uat/workspace.mjs';
import { tempDir } from './temp-dirs.mjs';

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

test('a room on this repository hands the launcher its closed folders, and no other scenario does', () => {
  const dir = tempDir('pb-repo-room-');
  const list = 'worktree /c\n';
  const rules = (lines) =>
    outsideEnv(scenario(`- repo: main\n- outside: none\n${lines}`), dir, (run, backends) => closedTo(run, backends, { root: '/c', home: '/h', list }));
  const env = rules('- agents: developer, critic');
  assert.match(env.POSTBOX_UAT_CLOSED, /\(deny file-read\* file-write\* \(subpath "\/c"\) \(subpath "\/h\/\.postbox"\)\)/);
  assert.match(env.POSTBOX_UAT_CLOSED, /claude\/projects/);
  assert.doesNotMatch(env.POSTBOX_UAT_CLOSED, /codex|gemini/, 'a CLI no agent runs on has nothing open');
  const mixed = rules('- agents: developer, critic\n- backends: critic=codex').POSTBOX_UAT_CLOSED;
  assert.match(mixed, /claude\/projects[\s\S]*codex\/\(sessions/);
  assert.equal(outsideEnv(scenario('- outside: none'), dir).POSTBOX_UAT_CLOSED, undefined);
});

test('the launcher puts a room’s rules after its own, since the last that matches a path holds', () => {
  assert.equal(profileFor({ POSTBOX_UAT_CLOSED: '(deny x)' }), `${PROFILE}\n(deny x)`);
  assert.equal(profileFor({}), PROFILE);
});

test('such a room’s workspace is seeded with the repository and its issue, and no other’s is', () => {
  const seeded = [];
  const seed = (workspace, issue) => seeded.push([workspace, issue]);
  seedProject(onIssue(scenario('- repo: main\n- outside: none'), '474'), '/w', seed);
  seedProject(scenario('- outside: none'), '/w', seed);
  assert.deepEqual(seeded, [['/w', 474]]);
});
