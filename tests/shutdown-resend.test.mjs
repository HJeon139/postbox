// A clean shutdown stops each turn and leaves what it took for the restart to reopen, as a resend (server/turn-stop.mjs,
// stopTurns). Only a loss uses up an entry’s one resend (#466): a crash, or a network failure after the harness accepted
// it. In the burndown room on 24 December 2026, two temporary agents whose task a crash had already sent again lost it
// at the next clean restart: the start failed their entries, and each closed as if it had finished its task.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Runtime } from '../server/runtime.mjs';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';

const givenTo = (adapter, se, text) => adapter.calls.filter((c) => c.sessionId === se.id && c.parts.some((m) => m.text === text)).length;
const entriesOf = (rt, se) => rt.delivery.inbox(se.id).map((e) => ({ state: e.state, resend: e.resend }));

/** Postbox starts again on the same store, as after a restart: what it holds in memory is gone. */
function restart(f) {
  const rt = new Runtime({ store: f.store, adapters: f.rt.adapters, config: f.rt.config });
  f.adapter.rt = rt;
  rt.drainAll();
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
