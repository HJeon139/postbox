// The standing-ask reader’s calls have no turn, so their cost goes on entries of their own on the work ledger; Work’s
// overview counts it in all, and in no agent’s, on the server and live on the page alike (#2310).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyWorkOverview } from '../app/js/work-overview-live.mjs';
import { workOverview } from '../server/work-overview.mjs';
import { summarize } from '../shared/work.mjs';

/** @param {any[]} entries */
const storeOf = (entries) => ({ epoch: 'ep', state: { seq: 10, threads: { room: {} }, items: {}, work: { room: entries } } });
const overviewOf = (/** @type {any[]} */ entries) => workOverview(storeOf(entries), 'room', new URLSearchParams(), async () => null);

test('the reader’s cost counts in Work’s overview, and in no agent’s', async () => {
  const entries = [
    { id: 't1', kind: 'turn', handle: 'lead', costUsd: 0.5 },
    { id: 'wr1', kind: 'reader', threadId: 'room', costUsd: 0.01, at: 1 },
  ];
  const s = await overviewOf(entries);
  assert.equal(s.effort.costUsd, 0.51);
  assert.equal(s.effort.turns, 1, 'a call isn’t a turn');
  assert.equal(s.byAgent.find((/** @type {any} */ a) => a.handle === 'lead').costUsd, 0.5);
  assert.equal((await overviewOf([{ id: 'wr1', kind: 'reader', costUsd: 0.01, at: 1 }])).effort.priced, true, 'priced with no turn');
  const later = { id: 'wr2', kind: 'reader', threadId: 'room', costUsd: 0.02, at: 2 };
  applyWorkOverview(s, { seq: 11, type: 'work.add', data: { entry: later } }, [...entries, later]);
  assert.equal(Math.round(s.effort.costUsd * 100) / 100, 0.53, 'and as each call lands');
  assert.equal(s.effort.costUsd, (await overviewOf([...entries, later])).effort.costUsd, 'as the server counts it');
});

test('Work’s detail view counts the reader’s cost in the room’s total, as the overview does, and in no agent’s or turn’s', async () => {
  const entries = [
    { id: 't1', kind: 'turn', handle: 'lead', costUsd: 0.5 },
    { id: 'wr1', kind: 'reader', threadId: 'room', costUsd: 0.01, at: 1 },
  ];
  const room = summarize(entries).effort;
  assert.equal(room.costUsd, (await overviewOf(entries)).effort.costUsd, 'the two views agree');
  assert.equal(room.turns, 1, 'a call isn’t a turn');
  assert.equal(summarize([entries[1]]).effort.priced, true, 'priced with no turn');
  assert.equal(summarize(entries, { handle: 'lead' }).effort.costUsd, 0.5, 'not in the agent’s');
  assert.equal(summarize(entries, { turnId: 't1' }).effort.costUsd, 0.5, 'not in the turn’s');
});
