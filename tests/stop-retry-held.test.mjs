// #2003, from the integrator's review: two more actions the person takes on a line they see. Stop on an allowed call,
// sent twice before the first's write is published, adds one “Stopped:” line, and its repeat is done already. Retry
// on a failed reply, clicked twice, starts one turn, also when its request is read back from the store first, where
// both clicks reach the await before either is marked.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act } from '../server/blocks.mjs';
import { retry } from '../server/turn-run.mjs';
import * as arrange from './arrange.mjs';
import { heldStore, setup } from './stop-reply-fixture.mjs';

/** A room on a store whose next commit is held while `during` runs; it returns what `during` returned. */
async function behindHeld(/** @type {(f: any) => any} */ arrange_, /** @type {(f: any, x: any) => Promise<any>} */ during) {
  const h = await heldStore();
  const f = await setup(async () => {}, h.store);
  const x = arrange_(f);
  await h.store.flush();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  const out = await during(f, x);
  h.release();
  await commit;
  await h.store.flush();
  await h.store.close();
  return out;
}

const voices = (/** @type {any} */ f) => f.rt.store.pending.items(f.t.id).filter((/** @type {any} */ i) => i.kind === 'voice').length;

test('#2003 Stop on an allowed call twice behind a held commit stops once: one “Stopped:” line, and the repeat is done already', async () => {
  const r = await behindHeld(
    (f) =>
      arrange.post(f.rt, f.t.id, { kind: 'allowedcall', sessionId: f.se.id, handle: f.se.handle, turnId: 'turn_last', summary: 'run ls', status: 'allowed' }),
    async (f, it) => {
      const before = voices(f);
      const results = [act(f.rt, f.t.id, it.id, 'stop', {}), act(f.rt, f.t.id, it.id, 'stop', {})];
      return { results, lines: voices(f) - before };
    },
  );
  assert.deepEqual(r.results, [{ ok: true }, { ok: true }], 'a repeat Stop is done already, not refused');
  assert.equal(r.lines, 1, 'one “Stopped:” line');
});

test('#2003 Stop stops an allowed call of the same turn that was added behind the held commit too', async () => {
  const r = await behindHeld(
    (f) =>
      arrange.post(f.rt, f.t.id, { kind: 'allowedcall', sessionId: f.se.id, handle: f.se.handle, turnId: 'turn_last', summary: 'run ls', status: 'allowed' }),
    async (f, it) => {
      const later = arrange.post(f.rt, f.t.id, {
        kind: 'allowedcall',
        sessionId: f.se.id,
        handle: f.se.handle,
        turnId: 'turn_last',
        summary: 'run pwd',
        status: 'allowed',
      });
      act(f.rt, f.t.id, it.id, 'stop', {});
      return f.rt.store.pending.item(f.t.id, later.id).status;
    },
  );
  assert.equal(r, 'stopped');
});

/** A failed reply whose request is kept in the store, read back through `blobs` before Retry sends it. */
function keptFailed(/** @type {any} */ f) {
  const message = { kind: 'user', text: 'Run the checks.', attachments: [] };
  const bytes = Buffer.from(JSON.stringify(message));
  f.rt.blobs = { get: async () => bytes };
  return arrange.post(f.rt, f.t.id, {
    kind: 'agent',
    sessionId: f.se.id,
    handle: f.se.handle,
    status: 'failed',
    text: 'It broke.',
    asked: { kind: 'user', messageRef: { sha256: 'a'.repeat(64), size: bytes.length } },
  });
}

test('#2003 Retry clicked twice on a failed reply whose request is kept starts one turn, both clicks reaching the read-back first', async () => {
  const runs = await behindHeld(keptFailed, async (f, it) => {
    let count = 0;
    f.rt.turnService.run = () => {
      count++;
    };
    await Promise.allSettled([retry(f.rt, f.t.id, it.id), retry(f.rt, f.t.id, it.id)]);
    return count;
  });
  assert.equal(runs, 1, 'one turn, not two');
});

test('#2003 Retry clicked again after the first is held behind a commit is refused before anything is read back', async () => {
  const r = await behindHeld(keptFailed, async (f, it) => {
    f.rt.turnService.run = () => {};
    await retry(f.rt, f.t.id, it.id);
    try {
      await retry(f.rt, f.t.id, it.id);
      return null;
    } catch (e) {
      return /** @type {any} */ (e);
    }
  });
  assert.equal(r?.status, 409);
  assert.equal(r.code, 'answered', 'a repeat, which the page shows no error for');
});

test('#2003 Retry clicked twice with no commit held: the click that reads back second is refused as a repeat', async () => {
  const f = await setup(async () => {});
  const it = keptFailed(f);
  let runs = 0;
  f.rt.turnService.run = () => {
    runs++;
  };
  const outcomes = await Promise.allSettled([retry(f.rt, f.t.id, it.id), retry(f.rt, f.t.id, it.id)]);
  assert.equal(runs, 1, 'one turn, not two');
  const refused = outcomes.filter((o) => o.status === 'rejected').map((o) => /** @type {any} */ (o).reason);
  assert.deepEqual(
    refused.map((e) => [e.status, e.code]),
    [[409, 'answered']],
    'the second click finds the first published while it read back, and the page shows no error for it',
  );
});
