// A temporary agent working on a copy moved between computers stays one (#2592; designs/architecture/child-sessions.md,
// “On another computer”): its branch goes back only at its end, and a copy here of a host’s project keeps the harness
// from trusting anything in it, which a room agent’s folder doesn’t.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeAgent } from '../server/agent-nesting.mjs';

/** A room with one temporary agent whose record says `child`, and what promotion would change. @param {any} child */
function room(child) {
  const changed = [];
  const persona = { id: 'p1', handle: '@kid', description: 'Working for @lead', child: { by: 's0', ...child } };
  const rt = {
    session: () => ({ id: 's1', handle: '@kid', personaId: 'p1' }),
    store: { pending: { persona: () => persona, session: () => ({ id: 's0', handle: '@lead' }) } },
    delivery: { leaving: new Set() },
    personas: { unmarkChild: (/** @type {any[]} */ ...a) => changed.push(['unmark', ...a]) },
    sessions: { update: (/** @type {any[]} */ ...a) => changed.push(['update', ...a]), tell: (/** @type {any[]} */ ...a) => changed.push(['tell', ...a]) },
  };
  return { rt, changed };
}

test('#2592 a temporary agent on another computer than its starter’s, or in a host’s copy here, can’t be made a room agent', () => {
  for (const [child, why] of /** @type {[any, RegExp][]} */ ([
    [{ back: { at: null } }, /another computer.*its branch comes back when it leaves\. Let it finish/],
    [{ hostsCopy: true }, /a host’s project.*its harness is kept from loading/],
  ])) {
    const { rt, changed } = room(child);
    assert.throws(() => placeAgent(rt, 's1', null), why);
    assert.deepEqual(changed, [], 'its record and brief are as they were');
  }
  const { rt, changed } = room({ back: null, hostsCopy: false });
  assert.deepEqual(placeAgent(rt, 's1', null), { ok: true, handle: '@kid' });
  assert.equal(changed[0][0], 'unmark', 'one on its starter’s computer still can');
});
