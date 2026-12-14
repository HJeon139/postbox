// A host turn's Interrupted card that can't be resumed any more isn't the agent's need (#2087): once a later turn of
// the agent has started there, the card stays in the room as a record, and its turn's end leaves the agent idle, not
// failed with nothing to click. The setup is tests/remote-turns-restart.test.mjs's “no record of it” case.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextNeed } from '../server/card-needs.mjs';
import * as arrange from './arrange.mjs';
import { restarted, rig, settled, starts, startUp, until } from './remote-turns-helpers.mjs';

test('#2087 an Interrupted card the host has no record of stops being the need once the next turn there ends', async () => {
  const { store, d } = restarted({ welcome: 'missing' });
  const r = rig({ store, d });
  /** @type {any[]} the needs the session is given, in order */
  const needs = [];
  arrange.onSessionUpdate(r.rt, (_id, patch) => void (Object.hasOwn(patch, 'needs') && needs.push(patch.needs)));
  startUp(r);
  await until(() => r.store.items(r.t.id).some((i) => i.kind === 'agent' && i.status === 'failed'), 'Interrupted');
  const failed = r.store.items(r.t.id).find((i) => i.kind === 'agent' && i.status === 'failed');
  assert.match(failed.error, /the host has no record of it/);
  // While it's the agent's latest turn there and nothing runs, it is the need: Resume works.
  assert.equal(needs.find(Boolean)?.itemId, failed.id);
  // The next turn there (Postbox's own resume, as in the 3 Dec room) starts and ends normally.
  await until(() => starts(d).length === 1, 'the next turn');
  d.end(starts(d)[0].turn);
  await settled(r);
  await until(() => r.se().remoteTurn.state === 'done', 'the next turn to end');
  assert.equal(r.store.items(r.t.id).find((i) => i.id === failed.id).status, 'failed', 'the card stays as a record');
  assert.equal(r.se().needs, null, 'not the need: nothing on it can be acted on');
  assert.equal(r.se().state, 'idle');
  assert.equal(nextNeed(r.rt, r.rt.store.pending.session(r.se().id)), null, 'nor what a later release finds');
});
