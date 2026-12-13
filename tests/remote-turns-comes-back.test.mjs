// Whether a turn that ended on a host goes on without the person (#2221): while it does, what it was asked isn’t lost, so
// a review’s author isn’t told its reviewer won’t answer (review-turns.mjs, checkAsks).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comesBack } from '../server/remote/turns-resume.mjs';

/** @param {any} remoteTurn @param {{ host?: string, registered?: boolean }} [o] */
function hosts(remoteTurn, { host = 'h1', registered = true } = {}) {
  const persona = { id: 'pe_1', remote: { hostId: host } };
  const rt = {
    store: { pending: { session: () => ({ id: 'se_1', personaId: 'pe_1', remoteTurn }) } },
    personas: { forSession: () => persona },
    placement: { registeredAdapter: () => (registered ? {} : null) },
  };
  return /** @type {any} */ ({ rt, restoring: new Map([['tr_kept', 'se_1']]) });
}
const interrupted = (/** @type {any} */ resume = {}, /** @type {any} */ more = {}) => ({
  hostId: 'h1',
  state: 'interrupted',
  resume: { why: 'interrupted', ...resume },
  ...more,
});

test('an interrupted turn, and one whose link was lost, comes back by itself', () => {
  assert.equal(comesBack(hosts(interrupted()), 'se_1'), true);
  assert.equal(comesBack(hosts({ hostId: 'h1', state: 'lost', turn: 'tr_kept' }), 'se_1'), true);
});

test('one that waits for the person doesn’t: a sign-in, a process that wouldn’t stop, too many tries, or a moved agent', () => {
  assert.equal(comesBack(hosts({ hostId: 'h1', state: 'signin', resume: { why: 'signin' } }), 'se_1'), false);
  assert.equal(comesBack(hosts(interrupted({ unkilled: true })), 'se_1'), false);
  assert.equal(comesBack(hosts(interrupted({}, { autoResumes: 100 })), 'se_1'), false);
  assert.equal(comesBack(hosts(interrupted(), { host: 'h2' }), 'se_1'), false);
  assert.equal(comesBack(hosts(interrupted(), { registered: false }), 'se_1'), false);
  assert.equal(comesBack(hosts({ hostId: 'h1', state: 'done', resume: null }), 'se_1'), false);
  assert.equal(comesBack(hosts(undefined), 'se_1'), false);
});
