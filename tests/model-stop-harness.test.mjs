// The documented stop_reason values below have no recorded turn yet; these use the stream’s existing event shapes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exitFailure } from '../server/adapters/claude-result.mjs';
import { createStreamMapper } from '../server/adapters/claude-stream.mjs';
import { createKiroMapper } from '../server/adapters/kiro-cli.mjs';

const context = () => new Proxy({ state: {}, persona: {}, signal: new AbortController().signal }, { get: (o, k) => (k in o ? o[k] : () => {}) });

test('Claude reports a refusal even when its result says success', () => {
  const mapper = createStreamMapper(context());
  mapper.push({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'refusal' } } });
  mapper.push({ type: 'result', subtype: 'success', is_error: false });
  assert.match(exitFailure(mapper, 0, '')?.message ?? '', /model stopped this turn.*refus/i);
});

test('Claude does not report an earlier refusal when a later message finishes', () => {
  const mapper = createStreamMapper(context());
  for (const reason of ['refusal', 'end_turn']) mapper.push({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: reason } } });
  mapper.push({ type: 'result', subtype: 'success', is_error: false });
  assert.equal(exitFailure(mapper, 0, ''), null);
});

test('Kiro identifies a refusal from its structured stop reason', () => {
  const mapper = createKiroMapper(context());
  mapper.push({ type: 'runFinished', data: { status: 'success', stopReason: 'refusal' } });
  assert.match(mapper.error ?? '', /model stopped this turn.*refus/i);
});
