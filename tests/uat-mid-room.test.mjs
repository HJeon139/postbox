// `- seed: mid-room` (tools/uat/mid-room.mjs): a run that starts in the middle of a room’s work.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { TURN_INPUT } from '../shared/limits.mjs';
import { roomItems } from '../tools/uat/mid-room.mjs';
import { parseScenario } from '../tools/uat/scenario.mjs';

const E2E = join(import.meta.dirname, 'uat', 'e2e');

test('a line is an item: the person’s to whom they addressed, or an agent’s, oldest first and all before now', () => {
  const [ask, reply] = roomItems('you to developer: Write it.\nsteward: The data: it’s wrong.\n', 1_000_000_000);
  assert.deepEqual([ask.kind, ask.to, ask.text], ['user', ['developer'], 'Write it.']);
  assert.deepEqual([reply.kind, reply.handle, reply.text], ['agent', 'steward', 'The data: it’s wrong.']);
  assert.ok(ask.at < reply.at && reply.at < 1_000_000_000);
  assert.throws(() => roomItems('no writer here', 0), /Line 1 of the room’s history has no writer/);
});

test('each seeded room’s ask is further back than any of its agents’ catch-up reaches', () => {
  for (const file of readdirSync(join(E2E, 'rooms'))) {
    const [ask, ...since] = roomItems(readFileSync(join(E2E, 'rooms', file), 'utf8'), Date.now());
    assert.equal(ask.kind, 'user', file);
    const { agents, seed, files } = parseScenario(readFileSync(join(E2E, 'scenarios', file), 'utf8'));
    assert.deepEqual([seed, `${files}.md`], ['mid-room', file]);
    for (const agent of agents)
      assert.ok(since.filter((it) => it.handle !== agent).length > TURN_INPUT.tailItems, `${file}: @${agent}’s catch-up would hold the ask`);
  }
});
