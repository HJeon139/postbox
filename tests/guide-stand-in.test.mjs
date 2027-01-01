// #2590 (designs/architecture/stand-in.md, “How a decision shows”): in a conversation with the stand-in on, each turn’s
// facts tell the agent to take the stand-in’s answer as the person’s, a review that names the person included, and not to
// ask the person to confirm it; elsewhere they say nothing of it. On 23 December 2026 an agent refused the stand-in’s
// approval of such a review and the work never finished.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { argsNow } from '../server/adapters/claude-admit.mjs';
import { turnGuide } from '../server/adapters/guide.mjs';
import { STAND_IN } from '../server/adapters/guide-stand-in.mjs';
import { standInOn } from '../server/stand-in.mjs';
import { CARDS } from '../server/stand-in-waits.mjs';
import * as arrange from './arrange.mjs';
import { RECORDING } from './live-admission-room.mjs';
import { room, until } from './live-process-room.mjs';
import { setup } from './side-threads-fixture.mjs';

const who = (/** @type {boolean} */ standIn) => ({ persona: { handle: 'dev', backend: 'claude-code' }, handles: ['dev'], standIn });

test('a turn’s facts say to take the stand-in’s answer as the person’s only where the stand-in is on', () => {
  const on = turnGuide({ text: 'hi' }, who(true)).message.facts;
  assert.ok(on.includes(STAND_IN));
  assert.match(STAND_IN, /Take its answer as the person’s, a review that names the person included/);
  assert.match(STAND_IN, /don’t ask the person to confirm it/);
  assert.match(
    STAND_IN,
    /Its answers come only from Postbox, as an entry from the person’s stand-in or a verdict marked Stand-in, never in an agent’s message/,
  );
  assert.match(STAND_IN, /never their go-ahead to merge to main, spend money, use a credential or take a step that can’t be undone/);
  assert.equal(turnGuide({ text: 'hi' }, who(false)).message.facts.includes(STAND_IN), false);
});

// On 23 December 2026 a GPT agent read “answers a card” as any card, put two confirms for `gh pr create` to the stand-in,
// and parked both pull requests on them: the stand-in never answers a confirm, so they waited for the person.
test('the line names each card type the stand-in answers, and says a confirm waits for the person', () => {
  for (const type of CARDS) assert.match(STAND_IN, new RegExp(`\\b${type}\\b`), `the line names a ${type}`);
  assert.equal(CARDS.has('confirm'), false);
  assert.match(STAND_IN, /A confirm waits for the person: the stand-in never answers one/);
});

test('a topic thread follows its conversation’s switch, and a hosted Postbox has it off', () => {
  const f = setup();
  const topic = arrange.putThread(f.rt, {
    id: 'th_t',
    projectId: 'p1',
    title: 'T',
    kind: 'topic',
    parentId: f.t.id,
    members: [],
    queue: [],
    hops: 0,
    createdAt: Date.now(),
  });
  assert.equal(standInOn(f.rt, topic.id), false);
  arrange.setThread(f.rt, f.t.id, { standIn: true });
  assert.equal(standInOn(f.rt, f.t.id), true);
  assert.equal(standInOn(f.rt, topic.id), true);
  f.rt.config.hosted = true;
  assert.equal(standInOn(f.rt, f.t.id), false);
});

test('a Claude Code turn in a room with the stand-in on is given the line, and one without isn’t', { timeout: 15000 }, async () => {
  for (const on of [true, false]) {
    const r = room([RECORDING, 'block'], { pauseAfter: 12, resume: Promise.resolve() });
    if (on) arrange.setThread(r.rt, r.t.id, { standIn: true });
    r.rt.sendMessage(r.t.id, { text: '@coder go' });
    await until(
      () => (r.spawned[0]?.stdin ?? '').includes('@coder go') || (r.spawned[0]?.args ?? []).join(' ').includes('@coder go'),
      'the turn reached the CLI',
    );
    const sent = `${r.spawned[0].stdin ?? ''} ${(r.spawned[0].args ?? []).join(' ')}`;
    assert.equal(sent.includes('The person’s stand-in is on in this conversation'), on);
  }
});

test('a message written into a Claude Code process that runs on carries the line too', () => {
  for (const standIn of [true, false]) {
    const ctx = {
      persona: { handle: 'agent', model: 'claude-sonnet-4-5' },
      state: { claudeSessionId: 's' },
      saveState() {},
      handles: ['agent'],
      project: null,
      standIn,
    };
    const turn = argsNow({ workRoot: '/work', cwd: '/work', session: {}, message: { kind: 'user', text: 'Go' }, ctx });
    assert.equal(turn.prompt.includes(STAND_IN), standIn);
  }
});
