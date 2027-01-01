// #1924: Antigravity gives no structured network field, and AGY_ERROR’s `retryable` flag can’t be trusted to mark a
// turn lost to the network (designs/backends.md, “Network failures”). Every ending from the recorded runs and agy
// 1.6.7’s RetryableFromErrorDetails is covered here: offline starts, short drops that recover, long drops that hang
// (#2880) or exit with status UNKNOWN and retryable: true, non-network errors that also carry retryable: true, and
// what a scheduled wake and a normal turn do with that failure.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { failureClass, isNetworkFailure } from '../server/harness-failure.mjs';
import { fireScheduledWake } from '../server/scheduled-wakes.mjs';
import { RESENT } from '../server/turn-finish.mjs';
import { needsYouNow } from '../shared/needs.mjs';
import { bounded, fakeCtx, GIVE_UP, harness, INIT, RESULT, RETRY, SAY, USER, write } from './agy-give-up-fixture.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const BAD_MODEL = readFileSync(new URL('fixtures/antigravity-cli/bad-model.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));

const EOF_SHORT =
  'agent executor error: generating and executing: request failed: Post "https://example.invalid/v1:streamGenerateContent?alt=sse": unexpected EOF';
const agyError = (/** @type {object} */ fields) => `AGY_ERROR: ${JSON.stringify(fields)}\n`;

/** Runs one Antigravity turn whose child emits stdout events and stderr text, then closes with `code`. */
async function runAgy({ events = [], stderr = '', code = 3 }) {
  const h = harness({
    giveUpWaitMs: 80,
    onSpawn({ child, close }) {
      write(child, ...events);
      if (stderr) child.stderr.write(stderr);
      close(code);
    },
  });
  const ctx = fakeCtx();
  const error = await h.adapter.deliver({}, { kind: 'user', text: 'Reply OK' }, ctx).then(
    () => null,
    (e) => e,
  );
  return { error, ctx, signals: h.signals };
}

test('#1924 offline start with no outgoing network matches bad --model and carries no network mark', async () => {
  const offline = await runAgy({
    events: [
      RESULT({
        conversation_id: '',
        status: 'ERROR',
        response: '',
        error: 'invalid model selection (--model "gemini-4-hydrogen-medium"): model not recognized',
        num_turns: 0,
      }),
    ],
    code: 1,
  });
  const badModel = await runAgy({ events: BAD_MODEL, code: 1 });
  for (const { error } of [offline, badModel]) {
    assert.ok(error, 'the turn failed');
    assert.equal(failureClass(error), null);
    assert.equal(isNetworkFailure(error), false);
  }
});

test('#1924 offline start with connections refused partway fails without a result or a network mark', async () => {
  const { error } = await runAgy({
    stderr: 'Eligibility check failed: Post "https://example.invalid/v1internal:loadCodeAssist": unexpected EOF\n',
    code: 1,
  });
  assert.ok(error, 'the turn failed');
  assert.match(error.message, /Eligibility check failed/);
  assert.equal(failureClass(error), null);
  assert.equal(isNetworkFailure(error), false);
});

test('#1924 short mid-turn network drop that agy retries and recovers from succeeds with no error', async () => {
  const { error, ctx, signals } = await runAgy({
    events: [INIT, USER, RETRY(1), RETRY(2), SAY(3, 'Back online.\n'), RESULT({ status: 'SUCCESS', response: 'Back online.\n' })],
    code: 0,
  });
  assert.equal(error, null);
  assert.deepEqual(signals, []);
  assert.equal(ctx.calls.text, 'Back online.\n');
});

test('#1924 long mid-turn drop where agy hangs after giving up fails without a network mark', async () => {
  const h = harness({
    giveUpWaitMs: 25,
    onSpawn({ child, close }) {
      write(child, INIT, USER, RETRY(1), GIVE_UP(2));
      child.on('group-signal', (_target, sig) => {
        if (sig === 'SIGINT') close(null, 'SIGINT');
      });
    },
  });
  const error = await bounded(
    h.adapter.deliver({}, { kind: 'user', text: 'Reply OK' }, fakeCtx()).then(
      () => null,
      (e) => e,
    ),
    4000,
    () => h.close(null, 'SIGINT'),
  );
  assert.ok(error, 'the turn failed');
  assert.equal(failureClass(error), null);
  assert.equal(isNetworkFailure(error), false);
});

test('#1924 long mid-turn drop that exits with AGY_ERROR UNKNOWN + retryable: true isn’t marked network', async () => {
  const stderr = agyError({ short_error: EOF_SHORT, status: 'UNKNOWN', error_code: 2, code_kind: 'grpc', retryable: true, error_id: 'err-1' });
  const cases = [
    ['before any output', [INIT, USER, RETRY(1), GIVE_UP(2), RESULT({ status: 'ERROR', response: '', error: EOF_SHORT })]],
    ['after partial output', [INIT, USER, SAY(1, 'Halfway'), RETRY(2), GIVE_UP(3), RESULT({ status: 'ERROR', response: 'Halfway', error: EOF_SHORT })]],
  ];
  for (const [label, events] of cases) {
    const { error } = await runAgy({ events, stderr, code: 3 });
    assert.ok(error, `${label}: the turn failed`);
    assert.equal(failureClass(error), null, `${label}: retryable: true does not mark network`);
    assert.equal(isNetworkFailure(error), false, label);
  }
});

test('#1924 non-network AGY_ERROR lines with retryable: true keep quota or plain failure, never network', async () => {
  const quotaCases = [
    {
      short_error: 'RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 1h.',
      status: 'RESOURCE_EXHAUSTED',
      error_code: 429,
      code_kind: 'http',
      retryable: true,
    },
    { short_error: 'RESOURCE_EXHAUSTED: quota reached. Resets in 30m.', status: 'RESOURCE_EXHAUSTED', error_code: 8, code_kind: 'grpc', retryable: true },
  ];
  for (const payload of quotaCases) {
    const { error } = await runAgy({
      events: [INIT, USER, GIVE_UP(1), RESULT({ status: 'ERROR', response: '', error: payload.short_error })],
      stderr: agyError(payload),
      code: 3,
    });
    assert.equal(failureClass(error)?.kind, 'quota', `${payload.code_kind} ${payload.error_code}`);
    assert.equal(isNetworkFailure(error), false, `${payload.code_kind} ${payload.error_code}`);
  }

  // Provider/server errors and UNKNOWN cases that agy’s RetryableFromErrorDetails also marks retryable: true.
  const nonNetworkRetryable = [
    { short_error: 'Request timeout', status: 'DEADLINE_EXCEEDED', error_code: 408, code_kind: 'http', retryable: true },
    { short_error: 'Bad gateway', status: 'UNAVAILABLE', error_code: 502, code_kind: 'http', retryable: true },
    { short_error: 'Service unavailable', status: 'UNAVAILABLE', error_code: 503, code_kind: 'http', retryable: true },
    { short_error: 'Gateway timeout', status: 'DEADLINE_EXCEEDED', error_code: 504, code_kind: 'http', retryable: true },
    { short_error: 'Deadline exceeded', status: 'DEADLINE_EXCEEDED', error_code: 4, code_kind: 'grpc', retryable: true },
    { short_error: 'Internal error', status: 'INTERNAL', error_code: 13, code_kind: 'grpc', retryable: true },
    { short_error: 'Service unavailable', status: 'UNAVAILABLE', error_code: 14, code_kind: 'grpc', retryable: true },
    {
      short_error: 'Our servers are experiencing high traffic right now, please try again in a minute.',
      status: 'UNKNOWN',
      error_code: 2,
      code_kind: 'grpc',
      retryable: true,
    },
    {
      short_error: 'The request timed out waiting for a response from the server. Please try again.',
      status: 'UNKNOWN',
      error_code: 2,
      code_kind: 'grpc',
      retryable: true,
    },
    { short_error: 'You have exhausted your quota on this model.', status: 'UNKNOWN', error_code: 2, code_kind: 'grpc', retryable: true },
    { short_error: '502 Bad Gateway', status: 'UNKNOWN', error_code: 2, code_kind: 'grpc', retryable: true },
    { short_error: '502 Bad Gateway', error_code: 0, retryable: true },
    { short_error: 'Our servers are experiencing high traffic right now, please try again in a minute.', error_code: 0, retryable: true },
  ];
  for (const payload of nonNetworkRetryable) {
    const { error } = await runAgy({
      events: [INIT, USER, GIVE_UP(1), RESULT({ status: 'ERROR', response: '', error: payload.short_error })],
      stderr: agyError(payload),
      code: 3,
    });
    const label = `${payload.status ?? 'no-status'} ${payload.error_code}`;
    assert.ok(error, label);
    assert.equal(failureClass(error), null, `${label} stays unclassified`);
    assert.equal(isNetworkFailure(error), false, `${label} is never network`);
  }
});

test('#1924 a turn or scheduled wake failing with AGY_ERROR UNKNOWN + retryable: true isn’t auto-resent or wake-retried', async () => {
  const stderr = agyError({ short_error: EOF_SHORT, status: 'UNKNOWN', error_code: 2, code_kind: 'grpc', retryable: true, error_id: 'err-1' });
  const { error: agyErr } = await runAgy({
    events: [INIT, USER, RETRY(1), GIVE_UP(2), RESULT({ status: 'ERROR', response: '', error: EOF_SHORT })],
    stderr,
    code: 3,
  });
  assert.ok(agyErr);

  // Scheduled wake: finishes instead of re-arming a network retry, and alerts the person.
  const wakeRoom = setup();
  const sc = wakeRoom.rt.schedule(wakeRoom.alpha.id, { inMs: 60_000, note: 'Check the run.' });
  wakeRoom.adapter.next.push(async () => {
    throw agyErr;
  });
  clearTimeout(wakeRoom.rt.timers.get(sc.id));
  fireScheduledWake(wakeRoom.rt, sc.id);
  await settle(wakeRoom.rt);
  assert.equal(wakeRoom.store.state.schedules[sc.id], undefined, 'wake is not retried');
  assert.equal(needsYouNow(wakeRoom.store.state.sessions[wakeRoom.alpha.id]), true);
  const wakeReply = wakeRoom.store.items(sc.threadId).findLast((/** @type {any} */ i) => i.kind === 'agent');
  assert.equal(wakeReply?.status, 'failed');
  assert.equal(wakeReply?.wakeRetry, undefined);

  // Normal turn: fails without immediate network resend (RESENT).
  const chatRoom = setup();
  chatRoom.adapter.next.push(async () => {
    throw agyErr;
  });
  chatRoom.rt.sendMessage(chatRoom.t.id, { text: '@alpha check this' });
  await settle(chatRoom.rt);
  const reply = chatRoom.store.items(chatRoom.t.id).findLast((/** @type {any} */ i) => i.kind === 'agent');
  assert.equal(reply?.status, 'failed');
  assert.notEqual(reply?.note, RESENT);
  assert.equal(chatRoom.adapter.calls.length, 1, 'not resent immediately');
});
