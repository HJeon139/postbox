import assert from 'node:assert/strict';
import test from 'node:test';
import { claudeProbeEnv, claudeRequestOk, claudeStepResult, claudeUpdateResult } from '../tools/conformance/claude.mjs';

const step = { guide: 'whole guide start-marker' };
const request = { system: [{ type: 'text', text: step.guide }], messages: [] };

test('a start requires its whole guide in every model request, not only in history', () => {
  assert.equal(claudeStepResult(0, [request], step).ok, true);
  assert.equal(claudeStepResult(0, [], step).ok, false);
  assert.equal(claudeStepResult(1, [request], step).ok, false);
  assert.equal(claudeStepResult(0, [{ system: [], messages: [step.guide] }], step).ok, false);
  assert.equal(claudeStepResult(0, [request, { system: [{ text: 'start-marker' }] }], step).ok, false);
});

test('the isolated Claude environment discards credentials and configuration from its parent', () => {
  const env = claudeProbeEnv('/tmp/probe', 'http://127.0.0.1:1234', {
    PATH: '/bin',
    ANTHROPIC_API_KEY: 'real',
    CLAUDE_CONFIG_DIR: '/private',
    AWS_SECRET_ACCESS_KEY: 'secret',
  });
  assert.equal(env.ANTHROPIC_API_KEY, 'postbox-conformance-placeholder');
  assert.equal(env.CLAUDE_CONFIG_DIR, '/tmp/probe/claude');
  assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
  assert.throws(() => claudeProbeEnv('/tmp/probe', 'https://example.com', {}), /127\.0\.0\.1/);
});

test('the fake accepts only the placeholder credential and no other authorization', () => {
  assert.equal(claudeRequestOk({ 'x-api-key': 'postbox-conformance-placeholder' }), true);
  assert.equal(claudeRequestOk({ 'x-api-key': 'real' }), false);
  assert.equal(claudeRequestOk({ 'x-api-key': 'postbox-conformance-placeholder', authorization: 'Bearer real' }), false);
});

test('a changed resume requires the whole replacement in this turn’s message, not in the system prompt or history', () => {
  const update = 'These replace the role and instructions.\n\n';
  const turn = (text) => ({ messages: [{ role: 'user', content: [{ type: 'text', text }] }] });
  const sent = turn(`${update}Reply with ok.`);
  const changed = { update, changed: true };
  assert.equal(claudeUpdateResult(0, [sent, sent], changed).ok, true);
  assert.equal(claudeUpdateResult(0, [{ messages: [{ role: 'user', content: update }] }], changed).ok, true);
  assert.equal(claudeUpdateResult(0, [], changed).ok, false);
  assert.equal(claudeUpdateResult(1, [sent], changed).ok, false);
  assert.equal(claudeUpdateResult(0, [sent], { update: '', changed: true }).ok, false);
  assert.equal(claudeUpdateResult(0, [sent, turn('Reply with ok.')], changed).ok, false);
  assert.equal(claudeUpdateResult(0, [{ system: [{ text: update }], messages: [] }], changed).ok, false);
  const history = { messages: [...sent.messages, { role: 'assistant', content: 'ok' }, ...turn('Reply with ok.').messages] };
  assert.equal(claudeUpdateResult(0, [history], changed).ok, false);
});

test('an unchanged resume requires no replacement in this turn’s message', () => {
  const update = 'These replace the role and instructions.';
  const unchanged = { update, changed: false };
  const user = (content) => ({ role: 'user', content });
  assert.equal(claudeUpdateResult(0, [{ messages: [user(update), user('Reply with ok.')] }], unchanged).ok, true);
  assert.equal(claudeUpdateResult(0, [{ messages: [user(update)] }], unchanged).ok, false);
  assert.equal(claudeUpdateResult(0, [], unchanged).ok, false);
});
