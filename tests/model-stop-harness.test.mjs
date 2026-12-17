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

test('Claude names a refusal that ends in an API error, with the error’s own words', () => {
  const said = 'API Error: Claude can’t help with this request.';
  const line = (/** @type {string | null} */ stop) => ({
    type: 'assistant',
    is_api_error_message: true,
    message: { id: 'm2', stop_reason: stop, content: [{ type: 'text', text: said }] },
  });
  const result = { type: 'result', subtype: 'success', is_error: true, result: said };
  const delta = { type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'refusal' } } };
  const failed = (/** @type {any[]} */ ...events) => {
    const mapper = createStreamMapper(context());
    for (const e of events) mapper.push(e);
    return exitFailure(mapper, 1, '')?.message ?? '';
  };
  const plain = failed(line(null), result);
  assert.match(plain, /can’t help with this request/);
  assert.equal(failed(delta, line(null), result), `The model stopped this turn: ${plain}`, 'the reason on the message before');
  assert.equal(failed(line('refusal'), result), `The model stopped this turn: ${plain}`, 'the reason on the error line');
  assert.equal(failed(delta, line(null), { ...result, api_error: 'connection_failed' }), plain, 'a lost connection isn’t the model’s');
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
