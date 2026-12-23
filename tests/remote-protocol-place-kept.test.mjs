// What a closing temporary agent’s daemon says it kept of the files git ignores (#2594; shared/remote-protocol-place.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateMessage } from '../shared/remote-protocol.mjs';
import { leftKept } from './remote-protocol-cases-place.mjs';

test('a close’s answer may say where the files git ignores were kept, or Postbox would refuse it and lose the branch too', () => {
  const r = validateMessage('daemon-to-postbox', { type: 'placed', id: 'p1', left: leftKept });
  assert.ok(r.ok, r.ok ? '' : r.error);
});

test('a deleted conversation’s kept folders are asked to go by its id alone', () => {
  const r = validateMessage('postbox-to-daemon', { type: 'place', id: 'k1', do: 'forget-kept', conversation: 'th_1' });
  assert.ok(r.ok, r.ok ? '' : r.error);
});
