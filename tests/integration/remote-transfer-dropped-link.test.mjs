// A link that drops while the daemon answers a file-put (#2592; designs/architecture/child-sessions.md, “On another
// computer”): the answer on the dead connection must hold up nothing on the next one. A real daemon in this process.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createMessageReader, encode, hostPaths, message, PROTOCOL_VERSION } from '../../shared/remote-protocol.mjs';
import { inProcessDaemon } from '../remote-broker-daemon-setup.mjs';
import { TOKEN, VERSION } from '../remote-broker-fixtures.mjs';
import { hostHome } from '../socket-base.mjs';

const say = (input, type, body) => input.write(encode(message('postbox-to-daemon', type, body)));

test('#2592 an answer stuck on a dropped connection holds up nothing on the next one, that transfer’s puts included', async (t) => {
  const home = hostHome('pbdl-');
  const p = hostPaths(home, VERSION);
  mkdirSync(p.root, { recursive: true, mode: 0o700 });
  writeFileSync(p.token, TOKEN, { mode: 0o600 });
  const { daemon: d } = inProcessDaemon(home, { log: () => {} });
  t.after(async () => {
    d.close();
    await rm(home, { recursive: true, force: true });
  });
  await d.start();
  // Connection A: its output stops draining once a file-took is written, as a stalled ssh channel's would.
  const inA = new PassThrough();
  let tookA = 0;
  const outA = {
    write: (s) => {
      if (s.includes('"file-took"')) tookA++;
      return !s.includes('"file-took"');
    },
    end() {},
    once() {},
  };
  d.connect({ input: inA, output: outA });
  say(inA, 'hello', { version: PROTOCOL_VERSION, token: TOKEN });
  const T = randomUUID();
  const bytes = Buffer.alloc(1024, 1);
  say(inA, 'file-put', { transfer: T, offset: 0, size: 4096, base64: bytes.toString('base64') });
  while (!tookA) await new Promise((ok) => setTimeout(ok, 10));
  inA.end(); // the link drops
  await new Promise((ok) => setTimeout(ok, 50));
  // Connection B: Postbox is back, asks where T stands, then asks something else.
  const inB = new PassThrough();
  const outB = new PassThrough();
  const got = [];
  const reader = createMessageReader('daemon-to-postbox', { onMessage: (m) => got.push(m), onError: () => {} });
  outB.on('data', (b) => reader.push(b));
  d.connect({ input: inB, output: outB });
  say(inB, 'hello', { version: PROTOCOL_VERSION, token: TOKEN });
  say(inB, 'file-put', { transfer: T, offset: 1024, size: 4096, base64: '' });
  say(inB, 'file-read', { transfer: randomUUID(), offset: 0 });
  say(inB, 'jobs', { turn: 'turn1' });
  await new Promise((ok) => setTimeout(ok, 1500));
  const types = got.map((m) => m.type + ':' + (m.message ?? m.why ?? ''));
  assert.ok(types.length > 1, `connection B answered nothing after its hello: ${JSON.stringify(types)}`);
  // Each of its asks is answered: where the transfer stands, the read of no such file, and the turn’s jobs.
  const took = got.find((m) => m.type === 'file-took' && m.transfer === T);
  assert.equal(took?.next, 1024, 'the put on the dropped link was written, and B hears where it stands');
  assert.ok(got.some((m) => m.type === 'file-gone' && m.transfer !== T));
  assert.ok(
    got.some((m) => !['welcome', 'file-took', 'file-gone'].includes(m.type)),
    `the jobs ask: ${JSON.stringify(types)}`,
  );
});
