// A clean shutdown stops each turn (server/shutdown-turns.mjs) and leaves what it took for the restart to reopen as it
// was (server/entry-resend.mjs). Only a loss uses up an entry’s one resend (#466): a crash, or a network failure after the
// harness accepted it. In the burndown room on 24 December 2026, two temporary agents whose task a crash had already sent
// again lost it at the next clean restart: the start failed their entries, and each closed as if it had finished its task.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { holdChildren, sweepChildren } from '../server/child-close.mjs';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { Runtime } from '../server/runtime.mjs';
import { entryLine } from '../server/turn-input.mjs';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';

const givenTo = (adapter, se, text) => adapter.calls.filter((c) => c.sessionId === se.id && c.parts.some((m) => m.text === text)).length;
const entriesOf = (rt, se) => rt.delivery.inbox(se.id).map((e) => ({ state: e.state, resend: e.resend }));

/**
 * Postbox starts again on the same store, as after a restart: what it holds in memory is gone. Its start’s passes in
 * server/index.mjs’s order: no child settles until what waited has gone on (holdChildren).
 */
function restart(f) {
  const rt = new Runtime({ store: f.store, adapters: f.rt.adapters, config: f.rt.config });
  f.adapter.rt = rt;
  holdChildren(rt);
  settleInterrupted(rt);
  rt.drainAll();
  sweepChildren(rt);
  return rt;
}

test('a clean shutdown reopens what its stopped turn took, even an entry a crash already sent again', async () => {
  const f = setup();
  const first = held();
  f.adapter.next.push(first.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  // Postbox stopped without shutting down: the start finds the turn’s take with no record of its end, and sends it again.
  const second = held();
  f.adapter.next.push(second.step);
  const afterCrash = restart(f);
  await sleep(5);
  assert.deepEqual(entriesOf(afterCrash, f.beta), [{ state: 'taken', resend: true }], 'the crash used up its one resend');
  // Then a clean shutdown, while that resend’s turn works on.
  const closing = afterCrash.stopTurns({ graceMs: 200 });
  second.release();
  await closing;
  const rt = restart(f);
  await settle(rt);
  assert.deepEqual(entriesOf(rt, f.beta), [{ state: 'delivered', resend: true }], 'the shutdown’s stop doesn’t fail it');
  assert.equal(givenTo(f.adapter, f.beta, '@beta the task'), 3, 'its agent is given it after each restart');
  first.release();
});

test('a crash during a resend still fails it, as a loss (#466)', async () => {
  const f = setup();
  const first = held();
  const second = held();
  f.adapter.next.push(first.step, second.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  restart(f);
  await sleep(5);
  const rt = restart(f);
  await settle(rt);
  assert.deepEqual(entriesOf(rt, f.beta), [{ state: 'failed', resend: true }]);
  assert.equal(givenTo(f.adapter, f.beta, '@beta the task'), 2);
  first.release();
  second.release();
});

/** A clean shutdown while the agent’s turn works on what it took, then the restart. */
async function shutDown(f, rt, step) {
  const closing = rt.stopTurns({ graceMs: 200 });
  step.release();
  await closing;
  return restart(f);
}

test('a clean shutdown leaves a fresh entry its one resend, for a crash after it', async () => {
  const f = setup();
  const first = held();
  const second = held();
  f.adapter.next.push(first.step, second.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  const afterShutdown = await shutDown(f, f.rt, first);
  await sleep(5);
  const [reopened] = afterShutdown.delivery.inbox(f.beta.id);
  assert.deepEqual(entriesOf(afterShutdown, f.beta), [{ state: 'taken', resend: false }], 'the shutdown used up nothing');
  assert.match(
    entryLine(reopened, () => null),
    /sent again in case it didn’t reach you/,
    'its agent still hears it was given it before',
  );
  // Postbox stops without shutting down: the crash is the entry’s first loss, so it goes again.
  const rt = restart(f);
  await settle(rt);
  assert.deepEqual(entriesOf(rt, f.beta), [{ state: 'delivered', resend: true }]);
  assert.equal(givenTo(f.adapter, f.beta, '@beta the task'), 3);
  second.release();
});

test('after a clean shutdown, a crash during the resend still fails it, as a second loss (#466)', async () => {
  const f = setup();
  const [first, second, third] = [held(), held(), held()];
  f.adapter.next.push(first.step, second.step, third.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  await shutDown(f, f.rt, first);
  await sleep(5);
  restart(f);
  await sleep(5);
  const rt = restart(f);
  await settle(rt);
  assert.deepEqual(entriesOf(rt, f.beta), [{ state: 'failed', resend: true }]);
  assert.equal(givenTo(f.adapter, f.beta, '@beta the task'), 3, 'given once, after the shutdown, and after the first crash');
  second.release();
  third.release();
});

test('a crash, a clean shutdown, then a crash: the shutdown gives back no resend the first crash used', async () => {
  const f = setup();
  const [first, second, third] = [held(), held(), held()];
  f.adapter.next.push(first.step, second.step, third.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  const afterCrash = restart(f);
  await sleep(5);
  await shutDown(f, afterCrash, second);
  await sleep(5);
  const rt = restart(f);
  await settle(rt);
  assert.deepEqual(entriesOf(rt, f.beta), [{ state: 'failed', resend: true }]);
  assert.equal(givenTo(f.adapter, f.beta, '@beta the task'), 3);
  first.release();
  third.release();
});

/** @beta, made a temporary agent of @alpha’s, as start_agent would, with its task and result in the conversation. */
function asChild(f) {
  const persona = f.store.pending.persona(f.beta.personaId);
  f.store.emit('persona', { ...persona, child: { by: f.alpha.id, parent: f.alpha.personaId, topicId: f.t.id, replyTo: f.t.id } });
}
const isChild = (f) => Boolean(f.store.pending.persona(f.beta.personaId)?.child);
const resultsTo = (rt, f) =>
  rt.delivery
    .inbox(f.alpha.id)
    .filter((e) => e.source === 'result')
    .map((e) => e.text);

test('a temporary agent whose task a crash sent again stays through a clean restart, and its task goes on (#2644)', async () => {
  const f = setup();
  asChild(f);
  const [first, second, third] = [held(), held(), held()];
  f.adapter.next.push(first.step, second.step, third.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  const afterCrash = restart(f);
  await sleep(5);
  const rt = await shutDown(f, afterCrash, second);
  await sleep(20);
  assert.ok(isChild(f), 'it is still here');
  assert.deepEqual(entriesOf(rt, f.beta), [{ state: 'taken', resend: true }], 'its task went to it once more');
  assert.equal(givenTo(f.adapter, f.beta, '@beta the task'), 3);
  assert.deepEqual(resultsTo(rt, f), [], 'its parent isn’t told it finished');
  first.release();
  third.release();
});

test('a temporary agent whose task a restart failed, lost twice, closes as failed, and its parent hears why (#2644)', async () => {
  const f = setup();
  asChild(f);
  const [first, second] = [held(), held()];
  f.adapter.next.push(first.step, second.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  restart(f);
  await sleep(5);
  const rt = restart(f);
  for (let i = 0; i < 200 && isChild(f); i++) await sleep(5);
  await settle(rt);
  assert.equal(isChild(f), false, 'it has left');
  const [result, ...more] = resultsTo(rt, f);
  assert.equal(more.length, 0);
  assert.doesNotMatch(result, /finished the task you gave it, and has left/);
  assert.match(
    result,
    /beta failed before it finished the task you gave it \(Postbox stopped or lost its connection twice while it worked, so its task couldn’t be sent to it again\)/,
  );
  first.release();
  second.release();
});
