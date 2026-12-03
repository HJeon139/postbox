// session.reply (#2083, shared/state-replies.mjs): one kept reply of a host turn, added to the session’s list as a new
// object, the newest KEPT_REPLIES kept.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply, emptyState } from '../shared/state.mjs';
import { KEPT_REPLIES } from '../shared/state-replies.mjs';

const reply = (/** @type {number} */ i) => ({ turn: 'ht', id: `call_${i}`, ok: true, text: `Reply ${i}.` });

test('#2083 session.reply adds one reply to the session, as a new object, and keeps the newest KEPT_REPLIES', () => {
  const s = emptyState();
  apply(s, 'session', { id: 's1', handle: 'a' });
  const before = s.sessions.s1;
  apply(s, 'session.reply', { id: 's1', reply: reply(0) });
  assert.notEqual(s.sessions.s1, before, 'a new session object');
  assert.equal(before.remoteReplies, undefined, 'the old one reads as it was');
  for (let i = 1; i <= KEPT_REPLIES; i++) apply(s, 'session.reply', { id: 's1', reply: reply(i) });
  const ids = s.sessions.s1.remoteReplies.map((/** @type {any} */ r) => r.id);
  assert.equal(ids.length, KEPT_REPLIES);
  assert.equal(ids[0], 'call_1', 'the oldest dropped');
  assert.equal(ids.at(-1), `call_${KEPT_REPLIES}`);
});

test('#2083 session.reply for a session that’s gone changes nothing, and one without its reply is refused', () => {
  const s = emptyState();
  apply(s, 'session.reply', { id: 's9', reply: reply(0) });
  assert.deepEqual(s.sessions, emptyState().sessions);
  apply(s, 'session', { id: 's1' });
  const before = JSON.stringify(s);
  assert.throws(() => apply(s, 'session.reply', { id: 's1' }), /needs its reply/);
  assert.equal(JSON.stringify(s), before, 'unchanged');
});
