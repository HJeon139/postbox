// A host’s failure at a turn’s start, as keptOnTurn hands it on (#732): the failed reply keeps its host and kind, and
// the error reads to everything else as the failure itself did before. `err.remote` says the host turn goes on
// (turns-end.mjs’s Sign-in needed and Interrupted), so a failure at the start, which never reached the host, carries
// none: its progress steps fail rather than stall, its agent isn’t told it lost its connection, and its model isn’t
// excused.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saysNothingOfItsModel } from '../server/model-runs.mjs';
import { FAILURE_KINDS, failure, keptOnTurn } from '../server/remote/ssh-failures.mjs';
import { failedHow } from '../server/turn-checks.mjs';

const HOST_ID = 'ho_1';

for (const kind of /** @type {(keyof typeof FAILURE_KINDS)[]} */ (Object.keys(FAILURE_KINDS))) {
  test(`#732: a host’s ${kind} failure at a turn’s start reads as it did before keptOnTurn, and its reply keeps the kind`, () => {
    const raw = failure(kind, 'host.example.com', { code: 127 });
    const kept = keptOnTurn(raw, HOST_ID);
    assert.equal(/** @type {any} */ (kept).remote, undefined, 'no err.remote, which says the host turn goes on');
    assert.equal(failedHow({ endErr: kept }, {}, false), failedHow({ endErr: raw }, {}, false), 'its steps end as before');
    assert.equal(failedHow({ endErr: kept }, {}, false), 'failed');
    assert.equal(saysNothingOfItsModel(kept), saysNothingOfItsModel(raw), 'its model is read as before');
    assert.deepEqual(/** @type {any} */ (kept).keptRemote, { hostId: HOST_ID, failure: kind }, 'what its reply keeps');
    assert.equal(kept.message, raw.message);
  });
}

test('#732: anything but a host’s failure goes on as it is', () => {
  const e = new Error('not the host’s');
  assert.equal(keptOnTurn(e, HOST_ID), e);
});
