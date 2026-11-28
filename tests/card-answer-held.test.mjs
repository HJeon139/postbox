// #2003: a card answered twice behind one held commit, as a double click or a second tab can, takes effect once. Each
// answer route reads the card the person sees from published state; the first answer’s write is still behind the commit
// when the second arrives, so each route also reads the card as written, held writes included, and refuses a repeat.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act } from '../server/blocks.mjs';
import { resolveDenial, resolvePermission } from '../server/permission-cards.mjs';
import { dismissPermission } from '../server/permission-expiry.mjs';
import * as arrange from './arrange.mjs';
import { heldStore, setup } from './stop-reply-fixture.mjs';

/**
 * A room on a store whose next commit the test holds, and a card in it. `answer` runs twice while the commit is held;
 * the result is each answer’s outcome, the voice lines the room gained and the notes sent to the agent.
 * @param {(f: any) => any} card @param {(f: any, it: any) => any} answer
 */
async function twiceBehindHeld(card, answer) {
  const h = await heldStore();
  const f = await setup(async () => {}, h.store);
  const it = card(f);
  /** @type {any[]} */
  const notes = [];
  const send = f.rt.delivery.send.bind(f.rt.delivery);
  f.rt.delivery.send = (/** @type {any} */ d) => {
    notes.push(d);
    return send(d);
  };
  const voices = () => f.rt.store.pending.items(f.t.id).filter((/** @type {any} */ i) => i.kind === 'voice').length;
  await h.store.flush();
  const before = voices();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  const outcomes = [];
  for (let n = 0; n < 2; n++) {
    try {
      outcomes.push({ ok: await answer(f, it) });
    } catch (e) {
      outcomes.push({ status: /** @type {any} */ (e).status, message: /** @type {any} */ (e).message });
    }
  }
  const lines = voices() - before;
  h.release();
  await commit;
  await h.store.flush();
  await h.store.close();
  return { outcomes, lines, notes };
}

test('#2003 a refusal allowed once twice behind a held commit is allowed once: one room line, one note', async () => {
  const r = await twiceBehindHeld(
    (f) =>
      arrange.post(f.rt, f.t.id, {
        kind: 'denial',
        sessionId: f.se.id,
        handle: f.se.handle,
        turnId: 'turn_last',
        summary: 'run npm test',
        status: 'open',
        rules: { once: 'Bash(npm test)', always: 'Bash(npm test)', alwaysWords: 'npm test', why: null },
      }),
    (f, it) => resolveDenial(f.rt, f.t.id, it.id, 'once'),
  );
  assert.deepEqual(r.outcomes[0], { ok: { ok: true } });
  assert.equal(r.outcomes[1].status, 409, 'the second answer is refused');
  assert.match(r.outcomes[1].message, /already answered/);
  assert.equal(r.lines, 1, 'one “Allowed once” line');
  assert.equal(r.notes.length, 1, 'one note to the agent');
});

test('#2003 a permission request allowed twice behind a held commit is allowed once: one room line', async () => {
  const r = await twiceBehindHeld(
    (f) => {
      const it = arrange.post(f.rt, f.t.id, { kind: 'permission', sessionId: f.se.id, handle: f.se.handle, summary: 'run ls', status: 'open' });
      f.rt.permissionWaits.set(it.id, { threadId: f.t.id, sessionId: f.se.id, timer: null, resolve: () => {} });
      return it;
    },
    (f, it) => resolvePermission(f.rt, f.t.id, it.id, 'allow'),
  );
  assert.equal(r.outcomes[1].status, 409, 'the second answer is refused');
  assert.equal(r.lines, 1, 'one “Allowed” line');
});

test('#2003 a block answered twice behind a held commit is answered once: one room line, one answer delivered', async () => {
  const r = await twiceBehindHeld(
    (f) =>
      arrange.post(f.rt, f.t.id, {
        kind: 'block',
        sessionId: f.se.id,
        handle: f.se.handle,
        turnId: 'turn_last',
        valid: true,
        block: { id: 'pick-1', type: 'choice', version: 1, fallback: 'Pick', prompt: 'Pick', options: [{ id: 'a', label: 'A' }] },
      }),
    (f, it) => act(f.rt, f.t.id, it.id, 'choose', { selected: ['a'] }),
  );
  assert.equal(r.outcomes[1].status, 409, 'the second answer is refused');
  assert.match(r.outcomes[1].message, /already answered/);
  assert.equal(r.lines, 1, 'one “Chose” line');
});

test('#2003 a permission card dismissed twice behind a held commit is dismissed once', async () => {
  const r = await twiceBehindHeld(
    (f) => arrange.post(f.rt, f.t.id, { kind: 'permission', sessionId: f.se.id, handle: f.se.handle, summary: 'run ls', status: 'allowed' }),
    (f, it) => dismissPermission(f.rt, f.t.id, it.id),
  );
  assert.deepEqual(r.outcomes[0], { ok: { ok: true } });
  assert.equal(r.outcomes[1].status, 409, 'the second Dismiss is refused');
  assert.match(r.outcomes[1].message, /already dismissed/);
});
