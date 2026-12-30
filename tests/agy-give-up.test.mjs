// #2880: when agy gives up after retries (an error_message step with no duration_seconds) and writes nothing more for
// a short time, Postbox stops its process group like a Stop, waits for it to exit, and fails the turn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GIVE_UP_WAIT_MS, watchGiveUp } from '../server/adapters/agy-give-up.mjs';
import { failureClass } from '../server/harness-failure.mjs';
import { bounded, CID, fakeCtx, GIVE_UP, harness, INIT, RESULT, RETRY, SAY, sleep, USER, write } from './agy-give-up-fixture.mjs';

test('#2880 agy gives up and hangs with no result: Postbox stops its group, waits for exit, and fails saying network/model unreachable', async () => {
  let groupGoneBeforeReject = false;
  const h = harness({
    giveUpWaitMs: 30,
    onSpawn({ child, close }) {
      write(child, INIT, USER, RETRY(1), GIVE_UP(2));
      child.on('group-signal', (target, sig) => {
        if (target === -4242 && sig === 'SIGINT') {
          setTimeout(() => {
            groupGoneBeforeReject = true;
            close(null, 'SIGINT');
          }, 25);
        }
      });
    },
  });
  const err = await bounded(
    h.adapter.deliver({}, { kind: 'user', text: 'hi' }, fakeCtx()).then(
      () => null,
      (e) => e,
    ),
    4000,
    () => h.close(130, 'SIGINT'),
  );
  assert.ok(err, 'the turn failed');
  assert.doesNotMatch(err.message, /timed out waiting for hung agy turn/);
  assert.deepEqual(h.signals[0], [-4242, 'SIGINT'], 'stopped agy’s process group like a Stop');
  assert.equal(groupGoneBeforeReject, true, 'waited for the group to exit before failing');
  assert.match(err.message, /network|model/i);
  assert.match(err.message, /couldn’t reach/i);
  assert.equal(failureClass(err), null, '#1924 retryable/network mark stays out');
});

test('#2880 agy gives up, hangs, and writes a result on SIGINT: Postbox uses its error and keeps quota marks', async () => {
  const h = harness({
    giveUpWaitMs: 30,
    onSpawn({ child, close }) {
      write(child, INIT, USER, RETRY(1), GIVE_UP(2));
      child.on('group-signal', (_target, sig) => {
        if (sig === 'SIGINT') {
          write(child, RESULT({ status: 'ERROR', response: '', error: 'agent executor error: upstream request failed' }));
          close(1);
        }
      });
    },
  });
  const err = await bounded(
    h.adapter.deliver({}, { kind: 'user', text: 'hi' }, fakeCtx()).then(
      () => null,
      (e) => e,
    ),
    4000,
    () => h.close(1),
  );
  assert.ok(err);
  assert.doesNotMatch(err.message, /timed out waiting for hung agy turn/);
  assert.match(err.message, /agent executor error: upstream request failed/);
  assert.match(err.message, /network|model/i);
});

test('#2880 agy gives up, hangs, and writes a quota result on SIGINT: quota classification is preserved', async () => {
  const h = harness({
    giveUpWaitMs: 30,
    onSpawn({ child, close }) {
      write(child, INIT, USER, GIVE_UP(1));
      child.on('group-signal', (_target, sig) => {
        if (sig === 'SIGINT') {
          write(child, RESULT({ status: 'RESOURCE_EXHAUSTED', response: '', error: 'Quota reached. Resets in 1h.' }));
          close(3);
        }
      });
    },
  });
  const err = await bounded(
    h.adapter.deliver({}, { kind: 'user', text: 'hi' }, fakeCtx()).then(
      () => null,
      (e) => e,
    ),
    4000,
    () => h.close(3),
  );
  assert.ok(err);
  assert.equal(failureClass(err)?.kind, 'quota');
});

test('#2880 agy gives up, hangs, and writes a result with empty error on SIGINT: uses the network/model message', async () => {
  const h = harness({
    giveUpWaitMs: 30,
    onSpawn({ child, close }) {
      write(child, INIT, USER, GIVE_UP(1));
      child.on('group-signal', (_target, sig) => {
        if (sig === 'SIGINT') {
          write(child, RESULT({ status: 'ERROR', response: '', error: '' }));
          close(1);
        }
      });
    },
  });
  const err = await bounded(
    h.adapter.deliver({}, { kind: 'user', text: 'hi' }, fakeCtx()).then(
      () => null,
      (e) => e,
    ),
    4000,
    () => h.close(1),
  );
  assert.ok(err);
  assert.doesNotMatch(err.message, /timed out waiting for hung agy turn/);
  assert.match(err.message, /couldn’t reach the network or the model/);
  assert.doesNotMatch(err.message, /: ERROR$/);
});

test('#2880 agy gives up and exits on its own with a result: no signal sent, normal failure preserved', async () => {
  const h = harness({
    giveUpWaitMs: 80,
    onSpawn({ child, close }) {
      write(child, INIT, USER, RETRY(1), GIVE_UP(2), RESULT({ status: 'ERROR', response: '', error: 'agent executor error: request failed' }));
      close(1);
    },
  });
  const err = await h.adapter.deliver({}, { kind: 'user', text: 'hi' }, fakeCtx()).then(
    () => null,
    (e) => e,
  );
  assert.ok(err);
  assert.deepEqual(h.signals, [], 'no SIGINT sent when agy exits on its own');
  assert.match(err.message, /The model stopped this turn: agent executor error: request failed/);
});

test('#2880 a turn agy is still retrying is never ended, however long a retry takes', async () => {
  const h = harness({
    giveUpWaitMs: 30,
    async onSpawn({ child, close }) {
      write(child, INIT, USER, RETRY(1));
      await sleep(90);
      write(child, { event: 'step_update', step_update: { conversation_id: CID, step_index: 2, state: 'ACTIVE', step_type: 'error_message' } });
      await sleep(90);
      write(child, RETRY(2));
      await sleep(90);
      write(child, SAY(3, 'Recovered.\n'), RESULT({ status: 'SUCCESS', response: 'Recovered.\n' }));
      close(0);
    },
  });
  const ctx = fakeCtx();
  await h.adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx);
  assert.deepEqual(h.signals, [], 'slow retries never trigger a stop');
  assert.equal(ctx.calls.text, 'Recovered.\n');
});

test('#2880 a turn whose stream goes on after a give-up step is never ended', async () => {
  const h = harness({
    giveUpWaitMs: 150,
    async onSpawn({ child, close }) {
      write(child, INIT, USER, GIVE_UP(1));
      await sleep(15);
      // Stream continues before the wait runs out; later work takes much longer than giveUpWaitMs.
      write(child, SAY(2, 'Still going'));
      await sleep(220);
      write(child, SAY(2, ' and done.\n'), RESULT({ status: 'SUCCESS', response: 'Still going and done.\n' }));
      close(0);
    },
  });
  const ctx = fakeCtx();
  await h.adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx);
  assert.deepEqual(h.signals, [], 'continuing stream cancels the wait');
  assert.equal(ctx.calls.text, 'Still going and done.\n');
});

test('#2880 a retry with duration_seconds: 0 arriving before the wait runs out cancels the wait', async () => {
  const h = harness({
    giveUpWaitMs: 150,
    async onSpawn({ child, close }) {
      write(child, INIT, USER, GIVE_UP(1));
      await sleep(15);
      write(child, RETRY(2));
      await sleep(220);
      write(child, SAY(3, 'Back.\n'), RESULT({ status: 'SUCCESS', response: 'Back.\n' }));
      close(0);
    },
  });
  const ctx = fakeCtx();
  await h.adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx);
  assert.deepEqual(h.signals, []);
  assert.equal(ctx.calls.text, 'Back.\n');
});

test('#2880 Stop pressed during the wait ends the turn as stopped, not failed', async () => {
  const ctx = fakeCtx();
  const h = harness({
    giveUpWaitMs: 250,
    onSpawn({ child, close }) {
      write(child, INIT, USER, GIVE_UP(1));
      setTimeout(() => ctx.abort.abort(), 15);
      child.on('group-signal', (_target, sig) => {
        if (sig === 'SIGINT') setTimeout(() => close(null, 'SIGINT'), 40);
      });
    },
  });
  await h.adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx);
  assert.deepEqual(h.signals, [[-4242, 'SIGINT']], 'only Stop’s SIGINT was sent');
});

test('#2880 a turn that writes SUCCESS right as the wait runs out resolves instead of failing a finished reply', async () => {
  const h = harness({
    giveUpWaitMs: 30,
    onSpawn({ child, close }) {
      write(child, INIT, USER, GIVE_UP(1));
      child.on('group-signal', (_target, sig) => {
        if (sig === 'SIGINT') {
          write(child, SAY(2, 'Finished just in time.\n'), RESULT({ status: 'SUCCESS', response: 'Finished just in time.\n' }));
          close(null, 'SIGINT');
        }
      });
    },
  });
  const ctx = fakeCtx();
  await bounded(h.adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx), 4000, () => h.close(0));
  assert.equal(ctx.calls.text, 'Finished just in time.\n');
});

test('#2880 a second give-up step after the stream went on still ends the turn if it hangs then', async () => {
  const h = harness({
    giveUpWaitMs: 120,
    async onSpawn({ child, close }) {
      write(child, INIT, USER, GIVE_UP(1));
      await sleep(15);
      write(child, SAY(2, 'Halfway...'));
      await sleep(160);
      write(child, GIVE_UP(3));
      child.on('group-signal', (_target, sig) => {
        if (sig === 'SIGINT') close(null, 'SIGINT');
      });
    },
  });
  const err = await bounded(
    h.adapter.deliver({}, { kind: 'user', text: 'hi' }, fakeCtx()).then(
      () => null,
      (e) => e,
    ),
    4000,
    () => h.close(130, 'SIGINT'),
  );
  assert.ok(err);
  assert.doesNotMatch(err.message, /timed out waiting for hung agy turn/);
  assert.deepEqual(h.signals[0], [-4242, 'SIGINT']);
  assert.match(err.message, /couldn’t reach the network or the model/);
});

test('#2880 watchGiveUp unrefs its timer and disarms it on Stop abort', () => {
  assert.equal(GIVE_UP_WAIT_MS, 15_000);
  const ac = new AbortController();
  let fired = 0;
  let unrefed = 0;
  let cleared = 0;
  /** @type {(() => void) | null} */
  let pending = null;
  const w = watchGiveUp({
    waitMs: 50,
    signal: ac.signal,
    onGiveUp: () => {
      fired++;
    },
    setTimer: /** @type {any} */ (
      (fn) => {
        pending = fn;
        return {
          unref() {
            unrefed++;
          },
        };
      }
    ),
    clearTimer: /** @type {any} */ (
      () => {
        cleared++;
        pending = null;
      }
    ),
  });
  w.saw(GIVE_UP(1));
  assert.equal(unrefed, 1, 'timer is unref’d');
  ac.abort();
  assert.equal(cleared, 1, 'abort clears the armed timer');
  pending?.();
  w.saw(GIVE_UP(2));
  assert.equal(fired, 0);
  assert.equal(w.triggered, false);
});
