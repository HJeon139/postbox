// A turn whose harness ended on its host before printing anything (#1217): the reply says so, with the exit code and
// where the harness’s stderr is kept. The rig is tests/remote-turns-helpers.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig, running, settled } from './remote-turns-helpers.mjs';

/** The turn’s failed reply, once the host said its harness ended with `exit`, having printed `lines`. */
async function endedWith(exit, lines = []) {
  const r = rig({ daemon: { lines: [] } });
  const turn = await running(r);
  for (const line of lines) r.d.append(turn, line);
  r.d.end(turn, exit);
  await settled(r);
  const reply = r.store.items(r.t.id).findLast((i) => i.kind === 'agent');
  return { turn, error: reply.error };
}

test('a harness that exits 0 on the host before printing anything says its exit code and where its stderr is', async () => {
  const { turn, error } = await endedWith({ code: 0, signal: null });
  assert.match(error, /exited with code 0 before printing anything/);
  assert.ok(error.includes(`~/.postbox-remote/turns/${turn}/err.log`), error);
});

test('a harness killed by a signal on the host before printing anything says the signal', async () => {
  const { error } = await endedWith({ code: null, signal: 'SIGKILL' });
  assert.match(error, /was ended by SIGKILL before printing anything/);
});

test('a harness that printed something before it ended isn’t said to have printed nothing', async () => {
  const { error } = await endedWith({ code: 1, signal: null }, ['not a stream line']);
  assert.doesNotMatch(error, /before printing anything/);
});
