// #2880 on a remote host: through the whole host pipeline (daemon, runner, shim, agy-standin), without changing the
// host’s protocol. When agy on the host gives up and hangs, Postbox sends stop, waits for it to exit, and fails the turn.

import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { AntigravityCliAdapter } from '../../server/adapters/antigravity-cli.mjs';
import { Store } from '../../server/store.mjs';
import { FIXTURES, gone, until } from './host.mjs';
import { onMachines, TEST } from './remote-pipeline-machines.mjs';
import { heard, postbox, replies, replyText, sentOf, settled, started } from './remote-pipeline-postbox.mjs';

async function gemini(m, postboxes, giveUpWaitMs = 250) {
  const bin = join(m.home, '.local', 'bin', 'agy');
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, `#!/bin/sh\nexec '${process.execPath}' '${join(FIXTURES, 'agy-standin.mjs')}' "$@"\n`);
  chmodSync(bin, 0o755);
  return postbox(m, postboxes, new Store(null), {
    adapter: (f) =>
      new AntigravityCliAdapter({
        bin: 'agy',
        workRoot: '/tmp/pb-remote-never',
        spawnImpl: f.spawnImpl,
        kill: f.kill,
        listProcesses: f.listProcesses,
        giveUpWaitMs,
      }),
    persona: { handle: 'gem', backend: 'antigravity-cli', model: 'gemini-4-hydrogen-low' },
    patch: { permissionMode: 'auto', tools: [] },
  });
}

const startFolders = (m) =>
  readdirSync(join(m.home, 'postbox-work'))
    .filter((f) => f.startsWith('agy.'))
    .map((f) => {
      try {
        return readdirSync(join(m.home, 'postbox-work', f));
      } catch (e) {
        if (/** @type {any} */ (e).code === 'ENOENT') return [];
        throw e;
      }
    });

test('#2880 host: agy gives up and hangs, writing a result on SIGINT: Postbox stops it on the host and uses its error', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes, 250);
    const s = await started(m, p, 'Please giveup-hang');
    await heard(m, s.run.pid, 'giveup-hang');
    const shim = (await heard(m, s.run.pid, 'shim')).pid;
    await heard(m, s.run.pid, 'sigint', 5000);
    await settled(p);
    await until(() => [s.runner, s.run.pid, shim].every(gone), 'the turn’s processes to exit on the host', 15_000);
    const failed = replies(p).findLast((i) => i.status === 'failed');
    assert.ok(failed, 'the turn failed');
    assert.match(failed.error, /agent executor error: request failed/);
    assert.match(failed.error, /network|model/i);
    assert.equal(sentOf(m, 'stop').length, 1, 'sent the existing host stop message');
    await until(() => startFolders(m).flat().length === 0, 'the plugin to go');
    assert.deepEqual(p.f.calls, [], 'nothing ran on this computer');
  }),
);

test('#2880 host: agy gives up and hangs with no result on SIGINT: Postbox stops it and fails saying network/model unreachable', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes, 250);
    const s = await started(m, p, 'Please giveup-hang-silent');
    await heard(m, s.run.pid, 'giveup-hang-silent');
    const shim = (await heard(m, s.run.pid, 'shim')).pid;
    await heard(m, s.run.pid, 'sigint', 5000);
    await settled(p);
    await until(() => [s.runner, s.run.pid, shim].every(gone), 'the turn’s processes to exit on the host', 15_000);
    const failed = replies(p).findLast((i) => i.status === 'failed');
    assert.ok(failed);
    assert.match(failed.error, /couldn’t reach the network or the model/);
    assert.equal(sentOf(m, 'stop').length, 1);
  }),
);

test('#2880 host: agy gives up and exits, keeps retrying slowly, or continues after the step behaves normally', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes, 250);

    const exited = await started(m, p, 'Please giveup-exit');
    await heard(m, exited.run.pid, 'end');
    await settled(p);
    const failed = replies(p).findLast((i) => i.status === 'failed');
    assert.match(failed?.error ?? '', /The model stopped this turn: agent executor error: gave up/);
    assert.equal(sentOf(m, 'stop').length, 0, 'no stop sent when agy exits on its own');

    const retried = await started(m, p, 'Please slow-retry');
    await heard(m, retried.run.pid, 'end');
    await settled(p);
    assert.match(replyText(p), /Recovered on host\./);
    assert.equal(sentOf(m, 'stop').length, 0, 'no stop sent on slow retries');

    const continued = await started(m, p, 'Please giveup-continue');
    await heard(m, continued.run.pid, 'end');
    await settled(p);
    assert.match(replyText(p), /Continued on host\./);
    assert.equal(sentOf(m, 'stop').length, 0, 'no stop sent when stream continues');
  }),
);
