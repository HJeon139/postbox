import assert from 'node:assert/strict';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { branchFor } from '../server/adapters/agent-worktree.mjs';
import { commitTurnAndReport } from '../server/adapters/agent-worktree-commit.mjs';
import { holdChildren } from '../server/child-close.mjs';
import * as arrange from './arrange.mjs';
import { commit, FIX, ready, room, SHA, verdict } from './review-note-fixture.mjs';
import { settle } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';
import { fakeGit } from './work-replay.mjs';

for (const source of ['result', 'scheduled']) {
  test('a report to the person after a ' + source + ' wake still gets checked', async () => {
    const f = room();
    f.adapter.next.push(ready);
    f.rt.delivery.send({ sessionId: f.alpha.id, threadId: f.t.id, source, text: 'Finish the change.', from: 'helper' });
    await settle(f.rt);
    assert.equal(f.asks.length, 1);
    assert.equal(f.adapter.calls[1].message.kind, 'notice');
  });
}

test('the judge sees the person’s earlier waiver alongside the latest instruction', async () => {
  const f = room({ answer: async () => verdict({ personWaived: true }) });
  arrange.post(f.rt, f.t.id, { kind: 'user', text: 'No review is needed for this task.' });
  await f.finish();
  assert.match(f.asks[0].prompt, /No review is needed for this task.*Finish the change/s);
  assert.equal(f.adapter.calls.length, 1);
});

test('a missing git show leaves the size unknown', async () => {
  const f = room();
  await f.finish();
  assert.match(f.asks[0].prompt, /"size":"unknown"/);
});

test('a single JSON fence around the verdict is readable', async () => {
  const f = room({ answer: async () => '```json\n' + FIX + '\n```' });
  await f.finish();
  assert.equal(f.adapter.calls[1]?.message.kind, 'notice');
});

test('an entry waiting without a new item takes priority over the check', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const f = room({ answer: () => promise });
  await f.finish();
  assert.equal(f.asks.length, 1);
  f.store.emit('entry.add', {
    sessionId: f.alpha.id,
    entry: { id: 'next', sessionId: f.alpha.id, threadId: f.t.id, source: 'result', from: 'helper', state: 'waiting' },
  });
  assert.ok(f.rt.delivery.wantsTurn(f.alpha.id));
  resolve(FIX);
  await settle(f.rt);
  assert.ok(!f.rt.delivery.inbox(f.alpha.id).some((e) => e.source === 'check'));
});

test('a temporary agent answers its starter and costs no judgment', async () => {
  const f = room();
  holdChildren(f.rt);
  await f.finish(async (c) => {
    f.store.emit('persona', { ...f.store.pending.persona(f.alpha.personaId), child: { by: f.beta.id, parent: f.beta.personaId } });
    await ready(c);
  });
  assert.equal(f.asks.length, 0);
});

test('Antigravity’s end-of-turn commit counts only if the project branch moved', async () => {
  const root = await realpath(tempDir('note-worktree-'));
  const cwd = join(root, 'worktrees', 'p', 'agent');
  const admin = join(root, 'repo', 'worktrees', 'agent');
  await mkdir(cwd, { recursive: true });
  await mkdir(admin, { recursive: true });
  await writeFile(join(admin, 'gitdir'), join(cwd, '.git'));
  await writeFile(join(admin, 'index'), 'fake index');
  for (const moved of [false, true]) {
    let result;
    const f = room({ backend: 'antigravity-cli' });
    await f.finish(async (c) => {
      c.text('Ready to merge.');
      const git = fakeGit([
        [/--git-common-dir$/, { stdout: join(root, 'repo') }],
        [/--show-toplevel$/, { stdout: c.project.folder }],
        [/config --get core.worktree/, { code: 1 }],
        [/status --porcelain/, { stdout: '?? file\0' }],
        [/symbolic-ref/, { stdout: 'refs/heads/' + branchFor(c.persona, c.project) }],
        [/commit-tree/, { stdout: SHA }],
        [/update-ref/, { code: moved ? 0 : 1, stdout: '' }],
        [/.*/, { stdout: '' }],
      ]);
      result = await commitTurnAndReport(cwd, c, join(root, 'work'), { git, log: () => {} });
    });
    assert.equal(result, moved);
    assert.equal(f.asks.length, Number(moved));
    if (moved) assert.ok(f.adapter.calls[1].message.text.includes(SHA));
  }
});

test('a second handoff waits for the first judgment and gets checked if still current', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const f = room({ answer: () => promise });
  await f.finish();
  await f.finish(async (c) => {
    commit(c, 'acdef12');
    c.text('The new fix is ready.');
  });
  assert.equal(f.asks.length, 1);
  resolve(FIX);
  await settle(f.rt);
  assert.equal(f.asks.length, 2);
  assert.equal(f.adapter.calls.length, 3);
  assert.match(f.adapter.calls[2].message.text, /acdef12/);
});
