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
