// A stored step always has its label (#2091). A step that moves to a new part of its reply is patched with only its id,
// part and place (server/reply-segment.mjs, moveUnplaced), and the reducer makes a step of a patch for an id the reply
// doesn’t hold. So a step the store didn’t hold yet was stored as those fields alone until its next commit point, and a
// crash in between left it that way: the page couldn’t draw it, and stopped loading.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
};

/** Every stored step with no label, after each event the store takes: what a crash at that moment would leave. */
function unlabeled(f) {
  const seen = [];
  f.store.subscribe((ev) => {
    for (const it of f.store.items(f.t.id)) for (const s of it.activity?.steps ?? []) if (typeof s.label !== 'string') seen.push({ after: ev.type, step: s });
  });
  return seen;
}

test('#2091 a step that moves to a later part is never stored without its label', async () => {
  const f = setup();
  const seen = unlabeled(f);
  /** Each write of a step, as the store logs it. @type {Record<string, any>[]} */
  const written = [];
  f.store.subscribe((ev) => ev.type === 'item.patch' && ev.data.activityStep && written.push(ev.data.activityStep));
  let go = () => {};
  const posted = new Promise((r) => {
    go = r;
  });
  let done = false;
  f.adapter.next.push(async (ctx) => {
    ctx.text('Let me look.');
    await posted;
    // Two steps taken once something was posted below the reply: both wait for the part the next words start. The
    // second starts a commit point, which stores the first, so at the move the store holds one and not the other.
    ctx.activity({ id: 'count', label: 'Ran wc -l answer.txt', state: 'done', ms: 5, input: 'command: wc -l answer.txt', output: '1 answer.txt' });
    ctx.activity({ id: 'check', label: 'Ran cat answer.txt', state: 'running', ms: null, input: 'command: cat answer.txt' });
    ctx.text('One line.');
    done = true;
  });
  f.rt.sendMessage(f.t.id, { text: '@alpha how long is it?' });
  await until(() => f.store.items(f.t.id).some((it) => it.kind === 'agent' && it.text === 'Let me look.'));
  arrange.post(f.rt, f.t.id, { kind: 'user', text: 'It’s short.' });
  go();
  await until(() => done);
  const part = f.store.items(f.t.id).findLast((it) => it.kind === 'agent')?.id;
  const moves = written.filter((s) => s.part === part && s.at === 0);
  assert.deepEqual(
    moves.find((s) => s.id === 'count'),
    { id: 'count', part, at: 0 },
    'a step the store holds is written as its move alone',
  );
  const whole = moves.find((s) => s.id === 'check');
  assert.equal(whole?.label, 'Ran cat answer.txt', 'one it doesn’t hold yet is written whole');
  assert.equal(whole?.input, undefined, 'as a commit point stores it: without its input (live-progress.md, “Commit points”)');
  await settle(f.rt);
  assert.deepEqual(seen, [], 'no stored step lacks its label at any point of the turn');
  const steps = f.store.items(f.t.id).find((it) => it.kind === 'agent')?.activity?.steps ?? [];
  assert.deepEqual(steps.map((s) => s.id).sort(), ['check', 'count'], 'and the turn keeps each step once');
});

test('#2091 a restart drops a step with no label that an earlier crash left in a reply, and keeps the rest', () => {
  const f = setup();
  const se = arrange.agentIn(f.rt, f.t.id, 'alpha');
  const reply = { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, status: 'done' };
  const steps = [
    { id: 'read', label: 'Read notes.md', state: 'done', ms: 12 },
    { id: 'left_by_a_crash' },
    { id: 'ran', label: 'Ran npm test', state: 'done', ms: 900 },
  ];
  const broken = arrange.post(f.rt, f.t.id, { ...reply, text: 'Both pass.', activity: { steps } });
  arrange.post(f.rt, f.t.id, { ...reply, text: 'Nothing else.', activity: { steps: [steps[0]] } });
  const patched = [];
  f.store.subscribe((ev) => ev.type === 'item.patch' && patched.push(ev.data.id));
  settleInterrupted(f.rt);
  assert.deepEqual(
    f.store.item(f.t.id, broken.id).activity.steps.map((s) => s.id),
    ['read', 'ran'],
    'the reply keeps its real steps',
  );
  assert.deepEqual(patched, [broken.id], 'and a reply with nothing wrong isn’t written');
});
