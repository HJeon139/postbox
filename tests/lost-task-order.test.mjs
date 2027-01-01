// Whether a temporary agent’s task was lost reads its inbox in arrival order across a restart (#2644): `seq` counts from
// 0 again in each process, so an entry delivered after a restart can hold a lower `seq` than one failed before it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lostTask } from '../server/child-waits.mjs';

const rtWith = (inbox) => ({ delivery: { inbox: () => inbox } });
const se = { id: 's1' };

test('an entry delivered after a restart, with a lower seq, means the lost task was answered', () => {
  const failed = { id: 'e1', state: 'failed', at: 1_000, seq: 500 };
  const delivered = { id: 'e2', state: 'delivered', at: 2_000, seq: 1 };
  assert.equal(lostTask(rtWith([failed, delivered]), se), undefined);
});

test('an entry delivered before the restart, with a higher seq, doesn’t answer a task lost after it', () => {
  const delivered = { id: 'e1', state: 'delivered', at: 1_000, seq: 500 };
  const failed = { id: 'e2', state: 'failed', at: 2_000, seq: 1 };
  assert.equal(lostTask(rtWith([delivered, failed]), se), failed);
});
