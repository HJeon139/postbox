// #2780 on a host (server/remote/turns-tools.mjs): a call Postbox refuses after it came, because the store closed while
// its files were read, means the agent went on after an earlier ending reaction, as on the laptop (server/mcp.mjs,
// refusedLate; tests/ending-reaction-mcp.test.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { rig, running, settled, until } from './remote-turns-helpers.mjs';

const ENDS = /Your turn ends here: what you write now isn’t posted\./;

test('#2780 on a host: a call refused late, as the store closed while its files were read, still means the turn goes on', async () => {
  const r = rig();
  const turn = await running(r);
  const theirs = arrange.post(r.rt, r.t.id, { kind: 'agent', handle: 'other', text: 'Merged.' });
  const reacted = r.d.tool(turn, 'react', { id: theirs.id, emoji: '👍', end: true });
  await until(() => r.d.replies.some((x) => x.id === reacted), 'the reaction’s reply');
  assert.match(r.d.replies.find((x) => x.id === reacted).text, ENDS);
  const live = /** @type {any} */ (arrange.liveTurn(r.rt, r.se().id));
  assert.equal(live.endedOnReaction, true, 'the turn ended on the reaction so far');
  const { store, assets } = r.rt;
  const read = assets.blockFiles;
  assets.blockFiles = async (...args) => {
    store.writable = false;
    store.cause = Object.assign(new Error('Postbox can’t write its event log (EIO).'), { code: 'EIO' });
    return read.apply(assets, args);
  };
  const refused = r.d.tool(turn, 'cancel_wake', { id: 'sc_none' });
  await until(() => r.d.replies.some((x) => x.id === refused), 'the refused call’s reply');
  assets.blockFiles = read;
  store.writable = true;
  store.cause = null;
  assert.match(r.d.replies.find((x) => x.id === refused).text, /EIO/);
  assert.equal(live.endedOnReaction, false, 'the agent went on, so what it writes next is posted');
  r.d.end(turn);
  await settled(r);
});
