// A turn’s start on a host without this Postbox’s version, end to end on the laptop (#464-b2b; designs/architecture/remote-hosts.md, “Keeping a host up to date”):
// a real Runtime and the real host manager, over a fake ssh whose attach exits 127 until the install
// has run, and then reaches tests/fake-daemon.mjs (tests/remote-e2e-install-rig.mjs). With the consent on, the turn waits for the automatic install and
// starts on the new version, and no failure reaches the thread. Nothing starts a process or opens a connection.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postbox } from './remote-e2e-install-rig.mjs';
import { until } from './remote-hosts-fixtures.mjs';

test('#464-b2b e2e: a turn on a host without this version, with the consent on, waits for the install and starts there', async () => {
  const p = postbox();
  try {
    await p.hosts.setKeepUpdated(p.hostId, true);
    p.rt.sendMessage(p.threadId, { text: 'hi' });
    const starts = () => p.d.received.filter((m) => m.type === 'start');
    await until(() => starts().length === 1, 'the turn to start on the host', 4000);
    assert.equal(p.host.runs.length, 1, 'one automatic install');
    assert.equal(p.hosts.status(p.hostId).update.outcome, 'installed');
    const failed = p.store.items(p.threadId).filter((i) => i.status === 'failed' || i.error);
    assert.deepEqual(failed, [], 'no failure reached the thread');
  } finally {
    await p.done();
  }
});

test('#1514 e2e: a host the person never set the consent for installs by itself, and the turn starts there', async () => {
  const p = postbox();
  try {
    p.rt.sendMessage(p.threadId, { text: 'hi' });
    await until(() => p.d.received.some((m) => m.type === 'start'), 'the turn to start on the host', 4000);
    assert.equal(p.host.runs.length, 1, 'one automatic install');
    const failed = p.store.items(p.threadId).filter((i) => i.status === 'failed' || i.error);
    assert.deepEqual(failed, [], 'no failure reached the thread');
  } finally {
    await p.done();
  }
});

test('#464-b2b e2e: Stop ends a turn that waits for the install at once, and the install goes on', async () => {
  const p = postbox({ hang: true });
  try {
    await p.hosts.setKeepUpdated(p.hostId, true);
    p.rt.sendMessage(p.threadId, { text: 'hi' });
    await until(() => p.host.runs.length === 1, 'the automatic install to start', 4000);
    const se = Object.values(p.rt.s.sessions).find((x) => x.threadId === p.threadId);
    await until(() => p.rt.s.sessions[se.id].state !== 'idle', 'the turn to be under way');
    p.rt.stop(se.id, { by: 'you' });
    await until(() => p.rt.s.sessions[se.id].state === 'idle', 'the turn to end', 1000);
    assert.equal(p.hosts.updating.has(p.hostId), true, 'the install is still running');
    assert.equal(p.d.received.filter((m) => m.type === 'start').length, 0, 'nothing started on the host');
  } finally {
    await p.done();
  }
});
