// A host’s daemon removes a deleted conversation’s kept folders (#2594, `place { do: 'forget-kept' }`,
// server/remote/host/daemon-place.mjs): that conversation’s, and no other’s, under ~/postbox-work/children/kept.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { encode, hostPaths, message, PROTOCOL_VERSION } from '../../shared/remote-protocol.mjs';
import { readMessages } from '../fake-daemon.mjs';
import { inProcessDaemon } from '../remote-broker-daemon-setup.mjs';
import { TOKEN, VERSION } from '../remote-broker-fixtures.mjs';
import { hostHome } from '../socket-base.mjs';

test('#2594 forget-kept removes that conversation’s kept folders on the host, and another conversation’s stay', async (t) => {
  const home = hostHome('pbkp-');
  const p = hostPaths(home, VERSION);
  mkdirSync(p.root, { recursive: true, mode: 0o700 });
  writeFileSync(p.token, TOKEN, { mode: 0o600 });
  const { daemon: d } = inProcessDaemon(home, { log: () => {} });
  t.after(async () => {
    d.close();
    await rm(home, { recursive: true, force: true });
  });
  await d.start();
  const input = new PassThrough();
  const output = new PassThrough();
  d.connect({ input, output });
  const msgs = readMessages(output);
  input.write(encode(message('postbox-to-daemon', 'hello', { version: PROTOCOL_VERSION, token: TOKEN })));
  await msgs.next('welcome');
  const kept = join(home, 'postbox-work', 'children', 'kept');
  for (const name of ['th_a-brisk-otter', 'th_ab-calm-heron']) mkdirSync(join(kept, name, 'scratch'), { recursive: true });
  input.write(encode(message('postbox-to-daemon', 'place', { id: 'k1', do: 'forget-kept', conversation: 'th_a' })));
  assert.deepEqual(await msgs.next('placed'), { type: 'placed', id: 'k1' });
  assert.equal(existsSync(join(kept, 'th_a-brisk-otter')), false);
  assert.ok(existsSync(join(kept, 'th_ab-calm-heron')));
});
