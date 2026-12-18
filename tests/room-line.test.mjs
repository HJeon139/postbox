// The room line (#1746, designs/508/1746-waiting-states.md): what a room’s work waits on, so a stalled room no longer
// reads “every agent idle” like a finished one.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roomLine, STALL_MS } from '../shared/room-line.mjs';
import { apply, emptyState } from '../shared/state.mjs';
import { headerOf } from '../shared/thread-header.mjs';

const NOW = 1_000_000_000;
const at = (/** @type {number} */ t) => `T${t}`;
const idle = (/** @type {string} */ id, extra = {}) => ({ id, handle: id, state: 'idle', finishedAt: NOW - STALL_MS - 60_000, ...extra });
const plan = { id: 'b1', sessionId: 'lead', title: 'Release plan', open: 3 };
/** @param {any} room */
const line = (room) => roomLine({ sessions: [], now: NOW, lastAt: NOW - STALL_MS - 60_000, ...room }, at);

test('a room with open progress steps and nothing run for 10 minutes reads stalled, naming the block', () => {
  assert.deepEqual(line({ sessions: [idle('lead'), idle('dev')], progress: [plan] }), {
    kind: 'stalled',
    text: 'Stalled for 11 min: nothing is running or scheduled, and 3 steps are open in ‘Release plan’',
  });
});

test('a room with no open progress step reads quiet, however long it has been idle', () => {
  assert.deepEqual(line({ sessions: [idle('lead')], progress: [] }), { kind: 'quiet', text: 'Quiet' });
});

test('open steps read quiet until 10 minutes pass with nothing run, so a step stalled at a turn’s end doesn’t stall the room at once', () => {
  const fresh = idle('lead', { finishedAt: NOW - 60_000 });
  assert.equal(line({ sessions: [fresh], progress: [plan] }).kind, 'quiet');
  assert.equal(line({ sessions: [idle('lead')], progress: [plan], lastAt: NOW - 5 * 60_000 }).kind, 'quiet', 'a new message counts as activity');
});

test('a scheduled wake reads waiting, not stalled, with when it wakes', () => {
  const schedules = { sc1: { id: 'sc1', sessionId: 'lead', at: NOW + 60_000 } };
  assert.deepEqual(line({ sessions: [idle('lead')], progress: [plan], schedules }), { kind: 'waiting', text: `Waiting: lead wakes at T${NOW + 60_000}` });
});

test('background work, a quota, a provider retry and a paused run clock each read waiting', () => {
  const job = idle('a', { jobs: [{ state: 'running', label: 'npm test' }] });
  const quota = idle('b', { quota: { until: NOW + 1000 } });
  const retry = idle('c', { state: 'failed', autoRetry: { at: NOW + 2000 } });
  const clocked = idle('d');
  const got = line({ sessions: [job, quota, retry, clocked], progress: [plan], clocks: { d: { state: 'paused' } } });
  assert.deepEqual(got, {
    kind: 'waiting',
    text: `Waiting: a’s background work · b out of quota until T${NOW + 1000} · c retries at T${NOW + 2000} · d’s run clock is paused`,
  });
});

test('a running turn reads working, and needs-you wins over every other line', () => {
  assert.deepEqual(line({ sessions: [idle('a', { state: 'tool' }), idle('b', { state: 'gen' }), idle('c')], progress: [plan] }), {
    kind: 'working',
    text: 'Working: 2 agents',
  });
  const schedules = { sc1: { id: 'sc1', sessionId: 'b', at: NOW + 60_000 } };
  assert.deepEqual(line({ sessions: [idle('a', { state: 'tool' }), idle('b', { state: 'needs' })], progress: [plan], schedules }), {
    kind: 'needs',
    text: '',
  });
});

test('a canceled or running wake doesn’t count as one still to come', () => {
  const schedules = { sc1: { id: 'sc1', sessionId: 'lead', at: NOW + 60_000, running: true } };
  assert.equal(line({ sessions: [idle('lead')], progress: [plan], schedules }).kind, 'stalled');
});

test('a thread’s header lists its progress blocks with open steps, and drops one once every step is closed', () => {
  const s = emptyState();
  apply(s, 'thread', { id: 'c', kind: 'room', createdAt: 1 });
  const steps = [
    { id: 'a', label: 'Build', state: 'done' },
    { id: 'b', label: 'Test', state: 'stalled' },
    { id: 'c', label: 'Ship', state: 'pending' },
  ];
  const block = { id: 'plan', type: 'progress', title: 'Release plan', steps };
  apply(s, 'item.add', { threadId: 'c', item: { id: 'b1', kind: 'block', sessionId: 'lead', valid: true, block, at: 10 } });
  assert.deepEqual(headerOf(s, 'c').progress, [{ id: 'b1', sessionId: 'lead', title: 'Release plan', open: 2 }]);
  const closed = steps.map((x) => ({ ...x, state: 'done' }));
  apply(s, 'item.patch', { threadId: 'c', id: 'b1', patch: { block: { ...block, steps: closed } } });
  assert.equal(headerOf(s, 'c').progress, undefined, 'a header with no open steps carries no list');
});
