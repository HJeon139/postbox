// copyOf (server/child-copy.mjs; designs/architecture/child-sessions.md, “Temporary copies of room agents”): which persona
// a child copies, by the name its parent gave. Handles keep the case they were made with, and an agent may type its own
// in any case, so every comparison ignores case (#2516).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyOf } from '../server/child-copy.mjs';

/**
 * A room of the given handles, each with a persona of the same id, and the session of the first, the caller.
 * @param {string[]} handles
 */
function room(handles) {
  const sessions = handles.map((handle) => ({ handle, personaId: handle }));
  const personas = Object.fromEntries(handles.map((handle) => [handle, { id: handle, handle }]));
  const rt = {
    sessions: { pendingIn: () => sessions },
    threads: { conversationToWrite: () => 't1' },
    store: { pending: { persona: (/** @type {string} */ id) => personas[id] } },
  };
  return { rt, se: { ...sessions[0], threadId: 't1' }, parent: personas[handles[0]], personas };
}

test('an agent named with capitals that passes its own handle as written gets a copy of itself', () => {
  const r = room(['Planner', 'critic']);
  assert.equal(copyOf(r.rt, r.se, r.parent, 'Planner'), r.parent);
  assert.equal(copyOf(r.rt, r.se, r.parent, '@planner'), r.parent);
});

test('a room agent named with capitals is copied by its handle in any case', () => {
  const r = room(['planner', 'Critic']);
  assert.equal(copyOf(r.rt, r.se, r.parent, 'critic'), r.personas.Critic);
  assert.equal(copyOf(r.rt, r.se, r.parent, '@CRITIC'), r.personas.Critic);
});

test('a room agent called Self or Me wins over the word for the caller', () => {
  const self = room(['planner', 'Self']);
  assert.equal(copyOf(self.rt, self.se, self.parent, 'self'), self.personas.Self);
  const me = room(['planner', 'me']);
  assert.equal(copyOf(me.rt, me.se, me.parent, 'Me'), me.personas.me);
});

test('“myself” and “yourself” mean the caller', () => {
  const r = room(['planner', 'critic']);
  assert.equal(copyOf(r.rt, r.se, r.parent, 'myself'), r.parent);
  assert.equal(copyOf(r.rt, r.se, r.parent, 'Yourself'), r.parent);
});
