import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workDetail } from '../server/work-detail.mjs';

const storeWith = (work) => ({ epoch: 'ep', state: { seq: 1, threads: { room: {} }, work: { room: work } } });
const getGit = async () => null;

test('the default Work answer counts the whole ledger and centers only the linked list', async () => {
  const turn = { kind: 'turn', id: 't1', handle: 'builder' };
  const commands = Array.from({ length: 120 }, (_, i) => ({ kind: 'command', id: `c${i}`, turnId: turn.id, handle: turn.handle, command: 'cat note' }));
  const reads = Array.from({ length: 70 }, (_, i) => ({ kind: 'read', id: `r${i}`, turnId: turn.id, handle: turn.handle, what: 'note' }));
  const store = storeWith([turn, ...commands, ...reads]);
  const answer = await workDetail(store, 'room', new URLSearchParams({ detail: '', at: 'c52' }), getGit);
  assert.equal(answer.summary.effort.turns, 1);
  const { commands: page, reads: other } = answer.pages;
  assert.equal(page.total, 120);
  assert.deepEqual(
    page.rows.map((row) => row.id),
    commands.slice(27, 77).map((row) => row.id),
  );
  assert.deepEqual(
    other.rows.map((row) => row.id),
    reads.slice(20).map((row) => row.id),
  );
});

test('a continuation is exclusive and does not run Git again', async () => {
  const turn = { kind: 'turn', id: 't1', handle: 'builder' };
  const commands = Array.from({ length: 120 }, (_, i) => ({ kind: 'command', id: `c${i}`, turnId: turn.id, handle: turn.handle, command: 'echo hi' }));
  const store = storeWith([turn, ...commands]);
  const first = await workDetail(store, 'room', new URLSearchParams({ detail: '' }), getGit);
  const cursor = first.pages.commands.rows[0].id;
  const earlier = await workDetail(store, 'room', new URLSearchParams({ detail: 'commands', older: cursor }), async () => {
    assert.fail('Scrolling ran Git again');
  });
  assert.deepEqual(Object.keys(earlier.pages), ['commands']);
  assert.equal(earlier.pages.commands.total, 120);
  assert.deepEqual(
    earlier.pages.commands.rows.map((row) => row.id),
    commands.slice(20, 70).map((row) => row.id),
  );
});

test('opening a file reads only its own newest changes and keeps exact effort', async () => {
  const file = { kind: 'file', id: 'f1' };
  const turn = { kind: 'turn', id: 't1', handle: 'builder', ms: 1234 };
  const changes = Array.from({ length: 55 }, (_, i) => ({ kind: 'change', id: `change${i}`, fileId: file.id, turnId: turn.id }));
  const other = { kind: 'change', id: 'unrelated', fileId: 'another', turnId: turn.id };
  const store = storeWith([file, turn, ...changes, other]);
  const first = await workDetail(store, 'room', new URLSearchParams({ detail: 'changes', file: file.id }), getGit);
  assert.equal(first.total, 55);
  assert.equal(first.effort.ms, 1234);
  assert.equal(first.effort.turns, 1);
  assert.deepEqual(first.rows, changes.slice(5));
  const second = await workDetail(store, 'room', new URLSearchParams({ detail: 'changes', file: file.id, older: first.before }), getGit);
  assert.deepEqual(second.rows, changes.slice(0, 5));
  assert.equal(second.before, null);
});

const turnOf = (id = 't1') => ({ kind: 'turn', id, handle: 'builder' });
const isConflict = (e) => e.status === 409 || e.statusCode === 409;

test('a continuation whose cursor is gone answers 409, never the whole list', async () => {
  const turn = turnOf();
  const commands = Array.from({ length: 120 }, (_, i) => ({ kind: 'command', id: `c${i}`, turnId: turn.id, handle: turn.handle, command: 'ls' }));
  const store = storeWith([turn, ...commands]);
  for (const side of ['older', 'newer']) {
    await assert.rejects(workDetail(store, 'room', new URLSearchParams({ detail: 'commands', [side]: 'gone' }), getGit), isConflict, side);
  }
});

test('files and remote edits open at their newest end; the other lists at their latest rows', async () => {
  const turn = turnOf();
  const files = Array.from({ length: 60 }, (_, i) => ({ kind: 'file', id: `f${i}`, path: `f${i}.txt`, lastAt: i }));
  const changes = files.map((f, i) => ({ kind: 'change', id: `ch${i}`, fileId: f.id, turnId: turn.id }));
  const edits = Array.from({ length: 60 }, (_, i) => ({ kind: 'edit', id: `e${i}`, path: `r${i}.txt`, turnId: turn.id, handle: turn.handle, at: i }));
  const store = storeWith([turn, ...files, ...changes, ...edits]);
  const { pages } = await workDetail(store, 'room', new URLSearchParams({ detail: '' }), getGit);
  assert.equal(pages.files.start, 0);
  assert.equal(pages.files.rows[0].id, 'f59', 'the newest file first');
  assert.equal(pages.remote.start, 0);
  assert.equal(pages.remote.rows[0].path, 'r59.txt', 'the newest remote edit first');
});

test('a commit row carries whether Git says it was pushed', async () => {
  const turn = turnOf();
  const commit = { kind: 'commit', id: 'abc123', turnId: turn.id, handle: turn.handle, at: 1 };
  const store = storeWith([turn, commit]);
  const git = { commits: { abc123: { pushed: true } }, files: {}, repos: [] };
  const { pages } = await workDetail(store, 'room', new URLSearchParams({ detail: '' }), async () => git);
  assert.equal(pages.vcs.rows.find((row) => row.id === 'abc123').pushed, true);
});

test('an opening read asks Git again; a cached read and a continuation reuse the last answer', async () => {
  const turn = turnOf();
  const store = storeWith([turn]);
  let calls = 0;
  const counted = async () => {
    calls++;
    return null;
  };
  await workDetail(store, 'room', new URLSearchParams({ detail: '' }), counted);
  await workDetail(store, 'room', new URLSearchParams({ detail: '' }), counted);
  assert.equal(calls, 2, 'each opening read runs Git, so a push shows');
  await workDetail(store, 'room', new URLSearchParams({ detail: '', cachedGit: '' }), counted);
  assert.equal(calls, 2, 'a cached read doesn’t');
});

test('an idle turn counts its failed commands', async () => {
  const turn = turnOf();
  const ok = { kind: 'command', id: 'c1', turnId: turn.id, handle: turn.handle, command: 'ls', state: 'done' };
  const bad = { kind: 'command', id: 'c2', turnId: turn.id, handle: turn.handle, command: 'false', state: 'failed' };
  const store = storeWith([turn, ok, bad]);
  const { pages } = await workDetail(store, 'room', new URLSearchParams({ detail: '' }), getGit);
  assert.deepEqual(pages.idle.rows[0].idleCounts, { commands: 2, failed: 1, files: 0 });
});

test('a refresh answers the span the person loaded, each row as it is now, Git’s answer included', async () => {
  const turn = turnOf();
  const commits = Array.from({ length: 120 }, (_, i) => ({ kind: 'commit', id: `k${i}`, turnId: turn.id, handle: turn.handle, at: i }));
  const store = storeWith([turn, ...commits]);
  // A push marked every commit, so k20, far below the newest 50, reads pushed too.
  const git = { commits: Object.fromEntries(commits.map((c) => [c.id, { pushed: true }])), files: {}, repos: [] };
  const q = new URLSearchParams({ detail: '', 'first.vcs': 'k20', 'last.vcs': 'k119', 'tail.vcs': '' });
  const { pages } = await workDetail(store, 'room', q, async () => git);
  assert.equal(pages.vcs.start, 20);
  assert.equal(pages.vcs.rows.length, 100);
  assert.equal(pages.vcs.rows[0].pushed, true, 'the oldest drawn commit carries the push');
});

test('a refresh span joins up to a page of what arrived at its end, and answers 409 when a drawn row is gone', async () => {
  const turn = turnOf();
  const commands = Array.from({ length: 230 }, (_, i) => ({ kind: 'command', id: `c${i}`, turnId: turn.id, handle: turn.handle, command: 'ls' }));
  const store = storeWith([turn, ...commands]);
  const span = (extra) => new URLSearchParams({ detail: '', 'first.commands': 'c70', 'last.commands': 'c169', ...extra });
  const joined = (await workDetail(store, 'room', span({ 'tail.commands': '' }), getGit)).pages.commands;
  assert.deepEqual([joined.start, joined.rows.length, joined.rows.at(-1).id], [70, 150, 'c219']);
  const held = (await workDetail(store, 'room', span({}), getGit)).pages.commands;
  assert.deepEqual([held.start, held.rows.length], [70, 100], 'without tail, only the span');
  await assert.rejects(workDetail(store, 'room', span({ 'last.commands': 'gone' }), getGit), isConflict);
});

test('#718 the version-control list marks each branch’s newest recorded commit, and unpushed commits over a day old', async () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = 10 * DAY;
  const turn = turnOf();
  const commit = (id, at, branch, extra = {}) => ({
    kind: 'commit',
    id,
    sha: id.repeat(7),
    branch,
    cwd: '/w/a',
    handle: 'builder',
    turnId: turn.id,
    at,
    files: [],
    added: 0,
    deleted: 0,
    message: id,
    ...extra,
  });
  const entries = [
    turn,
    commit('a', now - 3 * DAY, 'feat'), // old, not pushed: flagged
    commit('b', now - 2 * DAY, 'feat'), // the head of feat; pushed
    commit('c', now - 1000, 'other'), // recent, not pushed: not flagged
    commit('d', now - 3 * DAY, 'feat', { cwd: '/w/b', handle: 'second' }), // another agent’s own head
  ];
  const git = { files: {}, repos: [], commits: { a: { pushed: false }, b: { pushed: true }, c: { pushed: false }, d: { pushed: null } } };
  const answer = await workDetail(storeWith(entries), 'room', new URLSearchParams({ detail: '' }), async () => git, now);
  const rows = Object.fromEntries(answer.pages.vcs.rows.map((r) => [r.id, r]));
  const seen = (id) => [rows[id].head, rows[id].localOnly];
  assert.deepEqual([seen('a'), seen('b'), seen('c'), seen('d')], [[false, true], [true, false], [true, false], [true, false]]); // biome-ignore format: one table
});

test('#718 a turn’s view still marks only the branch’s newest recorded commit', async () => {
  const [one, two] = [turnOf('t1'), turnOf('t2')];
  const commit = (id, turnId, at) => ({
    kind: 'commit',
    id,
    sha: id.repeat(7),
    branch: 'feat',
    cwd: '/w/a',
    handle: 'builder',
    turnId,
    at,
    files: [],
    added: 0,
    deleted: 0,
    message: id,
  });
  const entries = [one, two, commit('a', 't1', 1), commit('b', 't2', 2)];
  const answer = await workDetail(storeWith(entries), 'room', new URLSearchParams({ detail: '', turn: 't1' }), async () => null);
  assert.deepEqual(
    answer.pages.vcs.rows.map((r) => [r.id, r.head]),
    [['a', false]],
  );
});
