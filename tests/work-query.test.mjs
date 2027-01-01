// #2117: correctness of workQuery’s secondary indexes (first-match semantics, rebuild on shrink or in-place splice,
// short/prefix SHA matching) and the ledger’s branch-cwd and left-commit guards.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger } from '../server/ledger.mjs';
import { commandSeen, commandStarted } from '../server/ledger-commands.mjs';
import { pendingReads } from '../server/store-held.mjs';
import { workIndexBuilds, workQuery } from '../server/work-query.mjs';

function ledgerOver(list, { git } = {}) {
  const emitted = [];
  const store = /** @type {any} */ ({
    state: { threads: { c: { id: 'c' } }, work: { c: list } },
    held: 0,
    views: new Map(),
    heldLog: [],
    emit(type, data) {
      emitted.push({ type, data });
      if (type === 'work.add') list.push(data.entry);
      if (type === 'work.patch') {
        const hit = list.find((x) => x.id === data.id);
        if (hit) Object.assign(hit, data.patch);
      }
    },
  });
  store.pending = pendingReads(store);
  return { ledger: new Ledger({ store, git, now: () => 1000 }), emitted };
}

test('#2117: commitsMatching handles both 7+ char prefix and short sha queries', () => {
  const list = [
    { id: 'c1', kind: 'commit', sha: 'abcdef1234567890' },
    { id: 'c2', kind: 'commit', sha: '12345' },
  ];
  const q = workQuery(list);
  assert.deepEqual(
    q.commitsMatching('abcdef1').map((e) => e.id),
    ['c1'],
  );
  assert.deepEqual(
    q.commitsMatching('1234567890').map((e) => e.id),
    ['c2'],
  );
  assert.deepEqual(
    q.commitsMatching('abc').map((e) => e.id),
    ['c1'],
  );
  assert.deepEqual(q.commitsMatching(''), []);
});

test('#2117: workQuery keeps first match for duplicate paths/toolUseIds, rebuilds on shrink, and rebuilds on in-place splice', () => {
  const list = [
    { id: 'f1', kind: 'file', path: '/p/dup.mjs' },
    { id: 'f2', kind: 'file', path: '/p/dup.mjs' },
    { id: 'c1', kind: 'command', toolUseId: 'tu_dup' },
    { id: 'c2', kind: 'command', toolUseId: 'tu_dup' },
    { id: 'b1', kind: 'branch', name: 'feat', cwd: '/p' },
    { id: 'cm1', kind: 'commit', sha: 'aaaaaaa1111111111' },
  ];
  // First-match semantics match main’s Array.find, and warming all four kinds exercises every kind’s hit check after reorder.
  assert.equal(workQuery(list).fileByPath('/p/dup.mjs')?.id, 'f1');
  assert.equal(workQuery(list).commandByToolUseId('tu_dup')?.id, 'c1');
  assert.deepEqual(
    workQuery(list)
      .branchesByName('feat')
      .map((e) => e.id),
    ['b1'],
  );
  assert.deepEqual(
    workQuery(list)
      .commitsMatching('aaaaaaa1111111111')
      .map((e) => e.id),
    ['cm1'],
  );

  // In-place rotation (same length, every entry shifted to a different index): every kind’s warmed index checks its hit and rebuilds.
  const beforeSplice = workIndexBuilds();
  list.unshift(list.pop());
  assert.equal(workQuery(list).fileByPath('/p/dup.mjs')?.id, 'f1');
  assert.equal(workQuery(list).commandByToolUseId('tu_dup')?.id, 'c1');
  assert.deepEqual(
    workQuery(list)
      .branchesByName('feat')
      .map((e) => e.id),
    ['b1'],
  );
  assert.deepEqual(
    workQuery(list)
      .commitsMatching('aaaaaaa1111111111')
      .map((e) => e.id),
    ['cm1'],
  );
  assert.equal(workIndexBuilds(), beforeSplice + 4);
});

test('#2117: each per-kind index takes in entries appended after its first build', () => {
  const list = [
    { id: 'f1', kind: 'file', path: '/p/a.mjs' },
    { id: 'c1', kind: 'command', toolUseId: 'tu1' },
    { id: 'b1', kind: 'branch', name: 'br1', cwd: '/p' },
    { id: 'cm1', kind: 'commit', sha: 'aaaaaaa1111111111' },
  ];
  assert.equal(workQuery(list).fileByPath('/p/a.mjs')?.id, 'f1');
  assert.equal(workQuery(list).commandByToolUseId('tu1')?.id, 'c1');
  assert.equal(workQuery(list).branchesByName('br1')[0]?.id, 'b1');
  assert.equal(workQuery(list).commitsMatching('aaaaaaa1111111111')[0]?.id, 'cm1');

  const before = workIndexBuilds();
  list.push(
    { id: 'f2', kind: 'file', path: '/p/b.mjs' },
    { id: 'c2', kind: 'command', toolUseId: 'tu2' },
    { id: 'b2', kind: 'branch', name: 'br2', cwd: '/p' },
    { id: 'cm2', kind: 'commit', sha: 'bbbbbbb2222222222' },
  );
  assert.equal(workQuery(list).fileByPath('/p/b.mjs')?.id, 'f2');
  assert.equal(workQuery(list).commandByToolUseId('tu2')?.id, 'c2');
  assert.equal(workQuery(list).branchesByName('br2')[0]?.id, 'b2');
  assert.equal(workQuery(list).commitsMatching('bbbbbbb2222222222')[0]?.id, 'cm2');
  assert.equal(workIndexBuilds(), before, 'appends are indexed incrementally without rebuilding');
});

test('#2117: workQuery rebuilds on shrink for all four kinds', () => {
  // Query the new key first after shrinking so a missing shrink guard fails as a stale miss.
  for (const [kind, oldEntry, newEntry, lookup] of [
    ['files', { id: 'f_old', kind: 'file', path: '/p/old.mjs' }, { id: 'f_new', kind: 'file', path: '/p/new.mjs' }, (l, k) => workQuery(l).fileByPath(k)],
    [
      'commands',
      { id: 'c_old', kind: 'command', toolUseId: 'tu_old' },
      { id: 'c_new', kind: 'command', toolUseId: 'tu_new' },
      (l, k) => workQuery(l).commandByToolUseId(k),
    ],
    [
      'branches',
      { id: 'b_old', kind: 'branch', name: 'old-br', cwd: '/p' },
      { id: 'b_new', kind: 'branch', name: 'new-br', cwd: '/p' },
      (l, k) => workQuery(l).branchesByName(k)[0] ?? null,
    ],
    [
      'commits',
      { id: 'cm_old', kind: 'commit', sha: '1111111aaaaaaaaaa' },
      { id: 'cm_new', kind: 'commit', sha: '2222222bbbbbbbbbb' },
      (l, k) => workQuery(l).commitsMatching(k)[0] ?? null,
    ],
  ]) {
    const shrunk = [oldEntry, { id: 'pad', kind: 'read' }];
    const oldKey = oldEntry.path ?? oldEntry.toolUseId ?? oldEntry.name ?? oldEntry.sha;
    const newKey = newEntry.path ?? newEntry.toolUseId ?? newEntry.name ?? newEntry.sha;
    assert.equal(lookup(shrunk, oldKey)?.id, oldEntry.id, `${kind}: warm`);
    const beforeShrink = workIndexBuilds();
    shrunk.length = 0;
    shrunk.push(newEntry);
    assert.equal(lookup(shrunk, newKey)?.id, newEntry.id, `${kind}: new key after shrink`);
    assert.equal(lookup(shrunk, oldKey), null, `${kind}: old key gone after shrink`);
    assert.equal(workIndexBuilds(), beforeShrink + 1, `${kind}: rebuilt once on shrink`);
  }
});

test('#2117: commitsMatching rebuilds when an in-place insert shifts another commit into a prefix bucket’s position', () => {
  const list = [
    { id: 'c_a', kind: 'commit', sha: 'aaaaaaa1111111111' },
    { id: 'c_b', kind: 'commit', sha: 'bbbbbbb2222222222' },
    { id: 'c_c', kind: 'commit', sha: 'ccccccc3333333333' },
  ];
  assert.deepEqual(
    workQuery(list)
      .commitsMatching('aaaaaaa1111111111')
      .map((e) => e.id),
    ['c_a'],
  );
  // Unshift N at index 0: index 0 still holds a commit, so only checking the 7-char prefix detects the stale bucket.
  list.unshift({ id: 'c_n', kind: 'commit', sha: 'nnnnnnn4444444444' });
  assert.deepEqual(
    workQuery(list)
      .commitsMatching('aaaaaaa1111111111')
      .map((e) => e.id),
    ['c_a'],
  );
});

test('#2117: recordChange patches an existing file entry instead of duplicating it, and commandEnded/compare skip a matching second-folder branch', async () => {
  const list = [
    { id: 'wb_first', kind: 'branch', name: 'feat-z', cwd: '/first' },
    { id: 'wb_second', kind: 'branch', name: 'feat-z', cwd: '/second' },
  ];
  let refCalls = 0;
  const { ledger, emitted } = ledgerOver(list, {
    git: async (cwd, args) => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { code: 0, stdout: `${cwd}\n`, stderr: '' };
      // First snapshot (before command) lacks feat-z; second snapshot (after) gains feat-z so compare must check branchesByName.
      if (args[0] === 'for-each-ref') {
        const out =
          refCalls++ === 0
            ? '* 1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa refs/heads/main\n'
            : '* 1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa refs/heads/main\n  1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa refs/heads/feat-z\n';
        return { code: 0, stdout: out, stderr: '' };
      }
      return { code: 1, stdout: '', stderr: '' };
    },
  });
  const turn = {
    id: 't1',
    threadId: 'c',
    work: { convId: 'c', se: { id: 's1', handle: 'coder' }, folder: '/second', projectFolder: '/second', host: null, denied: new Set() },
  };
  // First recordChange adds one file entry; second recordChange on the same path patches it without adding a duplicate.
  await ledger.recordChange(turn, { path: '/second/a.mjs', tools: 1, who: null }, { exists: false }, { exists: true, size: 5, big: true });
  assert.equal(list.filter((e) => e.kind === 'file' && e.path === '/second/a.mjs').length, 1);
  await ledger.recordChange(turn, { path: '/second/a.mjs', tools: 1, who: null }, { exists: true, size: 5, big: true }, { exists: true, size: 9, big: true });
  assert.equal(list.filter((e) => e.kind === 'file' && e.path === '/second/a.mjs').length, 1);
  assert.equal(emitted.filter((e) => e.type === 'work.patch').length, 1);

  // commandEnded and compare both match the SECOND branch entry (/second) and add no duplicate branch.
  list.push({ id: 'wc1', kind: 'command', toolUseId: 'tu1', command: 'git checkout -b feat-z', startedAt: 100, state: 'running' });
  await ledger.commandEnded(turn, 'wc1', { isError: false, text: "Switched to a new branch 'feat-z'", r: null, vcsCwd: '/second' });
  assert.equal(list.filter((e) => e.kind === 'branch' && e.name === 'feat-z').length, 2);
  list.push({ id: 'wc2', kind: 'command', toolUseId: 'tu2', command: 'git checkout -b feat-z', startedAt: 100, state: 'done' });
  commandStarted(ledger, turn, 'wc2');
  await commandSeen(ledger, turn, 'wc2');
  assert.equal(refCalls, 2);
  assert.equal(list.filter((e) => e.kind === 'branch' && e.name === 'feat-z').length, 2);
});

test('#2117: commandEnded and compare distinguish same-named branches in different folders, and leftBranch skips already-left or duplicate commits', async () => {
  const leftSha = '3333333ccccccccccccccccccccccccccccccccc';
  const activeSha = '5555555eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
  const nextSha = '4444444ddddddddddddddddddddddddddddddddd';
  const list = [
    { id: 'wb_other', kind: 'branch', name: 'feat-z', cwd: '/other' },
    { id: 'wcm_left', kind: 'commit', sha: leftSha, left: true },
    { id: 'wcm_active', kind: 'commit', sha: activeSha, left: false },
  ];
  let phase = 0;
  const git = async (cwd, args) => {
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { code: 0, stdout: `${cwd}\n`, stderr: '' };
    if (args[0] === 'for-each-ref') {
      const out = phase === 0 ? `* ${activeSha} refs/heads/main\n` : `* ${nextSha} refs/heads/main\n  ${nextSha} refs/heads/feat-z\n`;
      phase++;
      return { code: 0, stdout: out, stderr: '' };
    }
    if (args[0] === 'log') return { code: 0, stdout: '', stderr: '' };
    if (args[0] === 'rev-list') return { code: 0, stdout: `${leftSha}\n${activeSha}\n${activeSha}\n`, stderr: '' };
    return { code: 1, stdout: '', stderr: '' };
  };
  const { ledger, emitted } = ledgerOver(list, { git });
  const turn = {
    id: 't1',
    threadId: 'c',
    work: { convId: 'c', se: { id: 's1', handle: 'coder' }, folder: '/p', projectFolder: '/p', host: null, denied: new Set() },
  };
  list.push({ id: 'wc1', kind: 'command', toolUseId: 'tu1', command: 'git checkout -b feat-z', startedAt: 100, state: 'running' });
  await ledger.commandEnded(turn, 'wc1', { isError: false, text: "Switched to a new branch 'feat-z'", r: null, vcsCwd: '/p' });
  assert.equal(list.filter((e) => e.kind === 'branch' && e.name === 'feat-z' && e.cwd === '/p').length, 1);

  const turn2 = { id: 't2', threadId: 'c', work: { convId: 'c', se: { id: 's1', handle: 'coder' }, folder: '/p2', projectFolder: '/p2', host: null } };
  list.push({ id: 'wc2', kind: 'command', toolUseId: 'tu2', command: 'git reset --hard HEAD~1', startedAt: 100, state: 'done' });
  commandStarted(ledger, turn2, 'wc2');
  await commandSeen(ledger, turn2, 'wc2');
  assert.equal(list.filter((e) => e.kind === 'branch' && e.name === 'feat-z' && e.cwd === '/p2').length, 1);
  assert.equal(emitted.filter((e) => e.type === 'work.patch' && e.data.id === 'wcm_left').length, 0);
  assert.equal(emitted.filter((e) => e.type === 'work.patch' && e.data.id === 'wcm_active').length, 1);
});

test('#2899: newestCommit gives the newest that passes, looks back 50 commits, and survives an in-place splice', () => {
  const list = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, kind: 'commit', sha: `${i}`.padStart(8, 'a'), sessionId: i < 5 ? 'alpha' : 'beta' }));
  const q = workQuery(list);
  assert.equal(q.newestCommit(() => true)?.id, 'c59');
  assert.equal(
    q.newestCommit((e) => e.sessionId === 'alpha'),
    null,
    'older than the last 50',
  );
  list.splice(50, 10, { id: 'f1', kind: 'file', path: '/p/a.mjs' });
  assert.equal(q.newestCommit(() => true)?.id, 'c49');
  assert.equal(
    workQuery([]).newestCommit(() => true),
    null,
  );
});
