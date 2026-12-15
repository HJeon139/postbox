import assert from 'node:assert/strict';
import test from 'node:test';
import { claudeProbeEnv, claudeRequestOk, claudeStepResult } from '../tools/conformance/claude.mjs';

const step = { marker: 'resume-marker', guide: 'whole guide resume-marker' };
const request = { system: [{ type: 'text', text: step.guide }], messages: [] };

test('a resume requires its whole guide in every model request, not only in history', () => {
  assert.equal(claudeStepResult(0, [request], step).ok, true);
  assert.equal(claudeStepResult(0, [], step).ok, false);
  assert.equal(claudeStepResult(1, [request], step).ok, false);
  assert.equal(claudeStepResult(0, [{ system: [], messages: [step.guide] }], step).ok, false);
  assert.equal(claudeStepResult(0, [request, { system: [{ text: step.marker }] }], step).ok, false);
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
