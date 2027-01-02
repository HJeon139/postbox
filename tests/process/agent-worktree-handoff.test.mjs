// #1975, slice 2, against real git: one Antigravity agent’s work reaches another agent’s worktree through git. What
// the builder’s turn leaves is committed on its branch at the turn’s end (agent-worktree-commit.mjs), and the reviewer,
// in a worktree of the same repository whose branch has moved on, merges that branch. The merge is a command, which
// asks the person first in Ask and Accept edits, and needs Shell: this fake agy runs it directly, so no permission
// check runs here.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { branchFor } from '../../server/adapters/agent-worktree.mjs';
import { AntigravityCliAdapter } from '../../server/adapters/antigravity-cli.mjs';
import { git, home, project } from './agent-worktree-fixture.mjs';

/** A fake agy that runs `work(cwd)` in the folder it starts in, then ends its turn. @param {(cwd: string) => void} work */
const agyDoing = (work) => (/** @type {string} */ _bin, /** @type {string[]} */ _args, /** @type {any} */ opts) => {
  work(opts.cwd);
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
  setImmediate(() => {
    child.stdout.end(`${JSON.stringify({ type: 'result', result: 'ok', session_id: 'c1' })}\n`);
    child.stderr.end();
    setImmediate(() => child.emit('close', 0));
  });
  return child;
};

/** One turn of `persona` in project `p`, with an agy that does `work`. @param {any} p @param {string} workRoot @param {any} persona @param {(cwd: string) => void} work */
async function turnOf(p, workRoot, persona, work) {
  const adapter = new AntigravityCliAdapter({
    workRoot,
    settingsFile: join(home, 'handoff', `${persona.handle}-settings.json`),
    spawnImpl: /** @type {any} */ (agyDoing(work)),
    env: {},
  });
  const ctx = {
    signal: new AbortController().signal,
    mcpUrl: `http://127.0.0.1:1/mcp?session=se_${persona.handle}`,
    persona: { model: 'gemini-3.8-flash-high', permissionMode: 'ask', tools: [], description: '', instructions: '', ...persona },
    project: p,
    handles: ['builder', 'reviewer'],
    state: {},
    saveState() {},
    pathOf: () => null,
    text() {},
    status() {},
    reported() {},
    activity() {},
  };
  // The fake’s one line isn’t a whole turn, so agy’s end is a failure: the turn’s work is committed all the same.
  await adapter.deliver({}, { kind: 'user', text: 'Go.' }, ctx).catch(() => {});
  return adapter.folderFor(persona, p);
}

test('#1975 one agent’s turn-end commit is on its branch, and another agent’s worktree can merge it with git', async () => {
  const { project: p, workRoot } = await project('handoff');
  const builder = { id: 'pe_build', handle: 'builder' };
  const reviewer = { id: 'pe_review', handle: 'reviewer' };
  // The builder writes a file; Postbox commits it on the builder’s branch as the turn ends.
  const built = await turnOf(p, workRoot, builder, (cwd) => writeFileSync(join(cwd, 'feature.md'), 'built\n'));
  assert.equal(git(built, ['status', '--porcelain']), '', 'the builder’s turn is committed');
  // The reviewer’s own turn moves its branch on first, so the merge below is a real one, not a fast-forward.
  const reviewed = await turnOf(p, workRoot, reviewer, (cwd) => writeFileSync(join(cwd, 'notes.md'), 'reviewed\n'));
  assert.notEqual(reviewed, built, 'two worktrees');
  const before = git(reviewed, ['rev-parse', 'HEAD']).trim();
  // Then it merges the builder’s branch, as its own `git merge` would.
  const theirs = branchFor(builder, p);
  await turnOf(p, workRoot, reviewer, (cwd) => git(cwd, ['merge', '-q', '--no-edit', theirs]));
  assert.equal(readFileSync(join(reviewed, 'feature.md'), 'utf8'), 'built\n', 'the builder’s file is in the reviewer’s worktree');
  assert.equal(readFileSync(join(reviewed, 'notes.md'), 'utf8'), 'reviewed\n', 'beside the reviewer’s own');
  const parents = git(reviewed, ['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(' ').slice(1);
  assert.deepEqual(new Set(parents), new Set([before, git(built, ['rev-parse', 'HEAD']).trim()]), 'a merge of both branches');
  assert.equal(git(reviewed, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), branchFor(reviewer, p));
  assert.ok(!existsSync(join(p.folder, 'feature.md')), 'the person’s own checkout is as it was');
});
