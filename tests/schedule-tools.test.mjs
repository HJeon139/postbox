// schedule_wake (#458): an agent may have any number of wakes pending (the limit of 20, #362, went on 31 December 2026).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import { setup } from './side-threads-fixture.mjs';

const ask = (f, se) => scheduleWakeTool(f.rt, se.id, { in_minutes: 30, note: 'Check the run.' });
const mine = (f, se) => Object.values(f.store.state.schedules).filter((x) => x.sessionId === se.id);
/** Cancels what a test left armed, so no timer outlives it. */
const clear = (f) => {
  for (const sc of Object.values(f.store.state.schedules)) f.rt.cancelSchedule(sc.id);
};
test('an agent’s 30th pending wake is scheduled as its first is, and the tool names no limit', (t) => {
  const f = setup();
  t.after(() => clear(f));
  for (let i = 0; i < 30; i++) assert.equal(ask(f, f.alpha).ok, true);
  assert.equal(mine(f, f.alpha).length, 30);
  assert.doesNotMatch(TOOL_DEFS.find((x) => x.name === 'schedule_wake')?.description ?? '', /up to|pending/);
});
