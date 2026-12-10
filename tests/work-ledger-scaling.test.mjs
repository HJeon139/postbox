// #2117: the ledger finds a file by path (recordChange), a command by tool-use id (jobUpdate), a branch by name
// (commandEnded, compare), and commits by sha (newCommits, leftBranch) at a cost that doesn’t grow with how much work
// the conversation holds. Counted in reads of an entry’s fields, not in time: the same action on ten times the entries
// may read no more than three times as much.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger } from '../server/ledger.mjs';
import { commandSeen, commandStarted } from '../server/ledger-commands.mjs';
import { pendingReads } from '../server/store-held.mjs';
import { workIndexBuilds } from '../server/work-query.mjs';
import { heldStore } from './stop-reply-fixture.mjs';

const SMALL = 2000;
const LARGE = 20_000;

/** Makes a counted entry whose reads of `field` increment `reads.n`. */
function countedEntry(values, field, reads) {
  const e = { ...values };
  Object.defineProperty(e, field, {
    enumerable: true,
    get() {
      reads.n++;
      return values[field];
    },
  });
  return e;
}

const KINDS = ['file', 'command', 'branch', 'commit'];

/** `n` filler work entries (mix of commands, files, branches, commits) plus a target entry at the end. */
function countedWork(n, field, target) {
  const reads = { n: 0 };
  const list = Array.from({ length: n - 1 }, (_, i) => {
    const kind = KINDS[i % 4];
    const base = {
      id: `wk${i}`,
      kind,
      path: `/p/f${i}.mjs`,
      rel: `f${i}.mjs`,
      toolUseId: `tu${i}`,
      name: `b${i}`,
      cwd: '/p',
      sha: `${i.toString(16).padStart(7, '0')}${'a'.repeat(33)}`,
      state: 'done',
    };
    return countedEntry(base, field, reads);
  });
  list.push(countedEntry(target, field, reads));
  return { list, reads };
}

/** Builds a Ledger backed by a minimal in-memory store holding `list` as conversation `c`’s work. */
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

/** Runs `act` at SMALL and LARGE after `warm` has run once on each list, returning the field reads each took. */
async function readsAt(field, targetOf, warm, act) {
  const out = [];
  for (const n of [SMALL, LARGE]) {
    const c = countedWork(n, field, targetOf(n));
    await warm(c.list, n);
    c.reads.n = 0;
    await act(c.list, n);
    out.push(c.reads.n);
  }
  return out;
}

const bounded = (small, large, what) => assert.ok(large <= Math.max(3 * small, 12), `${what}: ${small} reads at ${SMALL} entries, ${large} at ${LARGE}`);

test('#2117: recordChange finds an existing file by path without walking the conversation’s work', async () => {
  const makeTurn = () => ({
    id: 't1',
    threadId: 'c',
    work: { convId: 'c', se: { id: 's1', handle: 'coder' }, folder: '/p', projectFolder: '/p', host: null },
  });
  const target = () => ({
    id: 'wf_target',
    kind: 'file',
    path: '/p/target.mjs',
    rel: 'target.mjs',
    before: { exists: false },
    after: { exists: false },
    handles: ['coder'],
    turns: ['t0'],
    written: 0,
    writtenDel: 0,
  });
  const before = { exists: false };
  const after = { exists: true, size: 5, big: true };
  const run = async (list) => {
    const { ledger } = ledgerOver(list);
    await ledger.recordChange(makeTurn(), { path: '/p/target.mjs', tools: 1, who: null }, before, after);
  };
  const [small, large] = await readsAt('kind', target, run, run);
  bounded(small, large, 'recordChange lookup by path');
});

test('#2117: jobUpdate finds a background command by toolUseId without walking the conversation’s work', async () => {
  const target = () => ({ id: 'wc_target', kind: 'command', toolUseId: 'tu_target', state: 'background', startedAt: 100 });
  const run = (list) => {
    const { ledger } = ledgerOver(list);
    ledger.jobUpdate({ threadId: 'c', toolUseId: 'tu_target' }, { kept: true });
  };
  const [small, large] = await readsAt('kind', target, run, run);
  bounded(small, large, 'jobUpdate lookup by toolUseId');
});

test('#2117: commandEnded checks known branches without walking the conversation’s work', async () => {
  const target = () => ({ id: 'wb_target', kind: 'branch', name: 'feat-x', cwd: '/p' });
  const run = async (list) => {
    const cmdId = `wc_end_${list.length}`;
    list.push({ id: cmdId, kind: 'command', toolUseId: `tu_end_${list.length}`, command: 'git checkout -b feat-x', startedAt: 100, state: 'running' });
    const { ledger } = ledgerOver(list);
    const turn = {
      id: 't1',
      threadId: 'c',
      work: { convId: 'c', se: { id: 's1', handle: 'coder' }, folder: '/p', projectFolder: '/p', host: null, denied: new Set() },
    };
    await ledger.commandEnded(turn, cmdId, { isError: false, text: "Switched to a new branch 'feat-x'", r: null, vcsCwd: '/p' });
  };
  const [small, large] = await readsAt('kind', target, run, run);
  bounded(small, large, 'commandEnded branch check');
});

test('#2117: compare, newCommits and leftBranch check branches and commits without walking the conversation’s work', async () => {
  const oldSha = '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const newSha = '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const target = () => ({ id: 'wcm_old', kind: 'commit', sha: oldSha, left: false });
  const run = async (list) => {
    let phase = 0;
    const git = async (_cwd, args) => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { code: 0, stdout: '/p\n', stderr: '' };
      if (args[0] === 'rev-parse' && args[1] === '--verify') return { code: 0, stdout: `${phase === 0 ? oldSha : newSha}\n`, stderr: '' };
      if (args[0] === 'symbolic-ref') return { code: 0, stdout: 'main\n', stderr: '' };
      if (args[0] === 'for-each-ref') {
        const line = phase === 0 ? `${oldSha} refs/heads/main\n` : `${newSha} refs/heads/main\n${newSha} refs/heads/feat-y\n`;
        phase++;
        return { code: 0, stdout: line, stderr: '' };
      }
      if (args[0] === 'log') return { code: 0, stdout: `${newSha} ${Math.floor(Date.now() / 1000)}\n`, stderr: '' };
      if (args[0] === 'rev-list') return { code: 0, stdout: `${oldSha}\n`, stderr: '' };
      return { code: 1, stdout: '', stderr: '' };
    };
    const { ledger } = ledgerOver(list, { git });
    const cmdId = `wc_git_${list.length}`;
    list.push({ id: cmdId, kind: 'command', toolUseId: `tu_git_${list.length}`, command: 'git commit --amend', startedAt: 100, state: 'done' });
    const turn = {
      id: 't1',
      threadId: 'c',
      work: { convId: 'c', se: { id: 's1', handle: 'coder' }, folder: '/p', projectFolder: '/p', host: null },
    };
    commandStarted(ledger, turn, cmdId);
    await commandSeen(ledger, turn, cmdId);
  };
  const [small, large] = await readsAt('kind', target, run, run);
  bounded(small, large, 'compare/newCommits/leftBranch lookup');
});

test('#2117: held workQuery sees held adds and structuredClone patches without copying or rebuilding per event', async () => {
  const h = await heldStore();
  const { store } = h;
  const ledger = new Ledger({ store });
  for (let i = 0; i < 400; i++) store.emit('work.add', { convId: 'c', entry: { id: `wk${i}`, kind: 'command', toolUseId: `tu${i}`, state: 'running' } });
  store.emit('work.add', { convId: 'c', entry: { id: 'wf0', kind: 'file', path: '/p/a.mjs', added: 1 } });
  store.emit('work.add', { convId: 'c', entry: { id: 'wcm0', kind: 'commit', sha: 'abcdef1234567890', left: false } });
  await store.flush();
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  const before = workIndexBuilds();
  // Patching a published entry triggers structuredClone in applyHeld; position-based workQuery must return the patched copy.
  for (let i = 0; i < 40; i++) {
    ledger.patch('c', `wk${i}`, { state: 'done' });
    assert.equal(ledger.workQuery('c').commandByToolUseId(`tu${i}`)?.state, 'done');
  }
  ledger.patch('c', 'wf0', { added: 99 });
  assert.equal(ledger.workQuery('c').fileByPath('/p/a.mjs')?.added, 99);
  ledger.patch('c', 'wcm0', { left: true });
  assert.equal(ledger.workQuery('c').commitsMatching('abcdef1234567890')[0]?.left, true);
  // Held adds are also visible immediately.
  ledger.add('c', { id: 'wb_held', kind: 'branch', name: 'feat-held', cwd: '/p' });
  assert.equal(ledger.workQuery('c').branchesByName('feat-held')[0]?.id, 'wb_held');
  assert.ok(workIndexBuilds() - before <= 4, `rebuilds during 40+ held ops across 4 kinds: ${workIndexBuilds() - before}`);
  assert.equal(store.views.get('work:c')?.copy, null, 'no copy of the list was made');
  h.release();
  await commit;
  await store.flush();
  await store.close();
});
