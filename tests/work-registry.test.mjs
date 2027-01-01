import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { headIds, recordedBranches, settledIds } from '../shared/work-local-only.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const commit = (id, extra = {}) => ({ id, kind: 'commit', sha: id.padEnd(40, 'a'), branch: 'feat', cwd: '/checkout', handle: 'alpha', at: 1, ...extra });

test('the newest recorded commit is grouped by the checkout root and host and skips rewritten commits', () => {
  const entries = [
    commit('a', { cwd: '/checkout/subfolder' }),
    commit('b', { at: 2 }),
    commit('c', { at: 3 }),
    commit('d', { host: { id: 'host' }, worktree: '/checkout' }),
    commit('e', { cwd: '/sibling', worktree: '/sibling' }),
  ];
  const git = { commits: { a: { worktree: '/checkout', pushed: false }, c: { left: true, pushed: null } } };
  assert.deepEqual([...headIds(entries, git)], ['b', 'd', 'e']);
  const group = recordedBranches(entries, git, Date.now()).find((row) => row.head?.id === 'b');
  assert.equal(group?.oldLocalOnly, 1);
  assert.equal(group?.status.left, true);
});

test('unpushed work that left its branch is still flagged, unless a newer commit took its place or its branch was pushed', () => {
  const git = {
    commits: {
      gone: { pushed: false, left: true },
      old: { pushed: false, left: true },
      now: { pushed: false },
      merged: { pushed: false },
      back: { pushed: false },
    },
  };
  const entries = [
    commit('gone', { branch: 'deleted' }),
    commit('old', { branch: 'amended' }),
    commit('now', { branch: 'amended', at: 2 }),
    commit('merged', { branch: 'merged' }),
    { id: 'p', kind: 'push', branch: 'merged', handle: 'alpha', at: 2 },
    commit('back', { branch: 'back', left: true }),
  ];
  assert.deepEqual([...settledIds(entries, git)], ['old', 'merged']);
  const flagged = Object.fromEntries(recordedBranches(entries, git, Date.now()).map((row) => [row.commit.branch, row.oldLocalOnly]));
  assert.deepEqual(flagged, { deleted: 1, amended: 1, merged: 0, back: 1 });
});

test('a topic’s tool reads only its room’s worktree registry and pages through it', async () => {
  const { rt, t, a, alpha, adapter } = setup();
  const other = rt.createThread({ projectId: t.projectId, title: 'Other room', personaIds: [a.id] });
  arrange.addWork(rt, other.id, commit('unrelated', { branch: 'unrelated' }));
  const topic = { id: 'th_topic', kind: 'topic', parentId: t.id, projectId: t.projectId, title: 'Topic', members: [], createdAt: 1 };
  arrange.putThread(rt, topic);
  for (let n = 0; n < 21; n++) {
    arrange.addWork(
      rt,
      t.id,
      commit(`c${n}`, {
        branch: `branch-${n}`,
        cwd: null,
        threadId: topic.id,
        worktree: '/remote/checkout',
        host: { id: 'host', name: 'Build host' },
        at: n,
      }),
    );
  }
  adapter.next.push(async (ctx) => {
    const token = arrange.turnToken(rt, alpha.id);
    const call = (args) => handleMcp(rt, alpha.id, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_worktrees', arguments: args } }, token);
    try {
      assert.equal(ctx.thread.id, topic.id);
      const first = await call({});
      assert.equal(first.result?.isError, false, JSON.stringify(first));
      const page = JSON.parse(first.result.content[0].text);
      assert.deepEqual([page.total, page.worktrees.length, page.nextSkip], [21, 20, 20]);
      assert.equal(page.worktrees[0].worktree, '/remote/checkout');
      assert.equal(page.worktrees[0].newestRecorded.pushed, null);
      const last = JSON.parse((await call({ skip: page.nextSkip })).result.content[0].text);
      assert.deepEqual(
        last.worktrees.map((row) => row.branch),
        ['branch-0'],
      );
      assert.equal(last.nextSkip, null);
      assert.equal((await call({ skip: -1 })).result?.isError, true);
    } catch (error) {
      failure = error;
    }
    checked = true;
    ctx.text('Read the registry.');
  });
  let checked = false;
  let failure;
  rt.sendMessage(topic.id, { text: '@alpha read the registry' });
  await settle(rt);
  if (failure) throw failure;
  assert.equal(checked, true);
});
