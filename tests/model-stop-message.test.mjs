import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelStopMessage } from '../server/model-stop-message.mjs';

test('a provider quota or transient failure says the model stopped and preserves the reason', () => {
  assert.equal(modelStopMessage('Usage limit reached', { kind: 'quota', until: null }), 'The model stopped this turn: Usage limit reached');
  assert.equal(modelStopMessage('Provider overloaded', { kind: 'transient', status: 529 }), 'The model stopped this turn: Provider overloaded');
});

test('a network or unclassified failure is not attributed to the model', () => {
  assert.equal(modelStopMessage('Connection lost', { kind: 'network' }), 'Connection lost');
  assert.equal(modelStopMessage('Tool failed', null), 'Tool failed');
});
