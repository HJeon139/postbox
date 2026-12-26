import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askPlace } from '../server/remote/hosts-places.mjs';

test('a canceled observation stops waiting for an unreachable host and releases its need', async () => {
  const needs = new Set();
  const controller = new AbortController();
  const hosts = {
    need: (_host, why) => needs.add(why),
    release: (_host, why) => needs.delete(why),
    async ensureWelcome() {
      controller.abort(new Error('Observation deadline'));
      return new Promise(() => {});
    },
    link: () => assert.fail('an expired observation must not send a message'),
  };
  await assert.rejects(
    askPlace(hosts, 'h1', { do: 'observe', folder: '/app', commits: ['a'.repeat(40)] }, { signal: controller.signal }),
    /Observation deadline/,
  );
  assert.equal(needs.size, 0);
});
