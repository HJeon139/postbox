// A host for tests of what moves over the daemon link (#2592): a real daemon in this process, reached through a stand-in
// for the ssh link that counts the chunks in flight. Moved out of tests/integration/remote-transfer.test.mjs.

import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { createMessageReader, encode, hostPaths, message, PROTOCOL_VERSION } from '../shared/remote-protocol.mjs';
import { inProcessDaemon } from './remote-broker-daemon-setup.mjs';
import { TOKEN, VERSION } from './remote-broker-fixtures.mjs';
import { hostHome } from './socket-base.mjs';

/**
 * A daemon in a temp home, and a host manager whose one link reaches it. `drop(n)` makes the link lose the nth message
 * Postbox sends from then on, as a link that drops before the line leaves. The link counts the chunks in flight.
 * @param {import('node:test').TestContext} t
 */
export async function standInHost(t) {
  const home = hostHome('pbtr-');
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
  const l = Object.assign(new EventEmitter(), { connected: true, sent: /** @type {any[]} */ ([]), most: 0, out: 0, lose: 0, mute: 0 });
  const reader = createMessageReader('daemon-to-postbox', {
    onMessage: (m) => {
      if (!['file-took', 'file-chunk', 'file-gone'].includes(m.type)) return l.emit('message', m);
      l.out--;
      // An answer lost on the way back, as with a link that drops once the host has written the chunk.
      if (!(l.mute && --l.mute === 0)) l.emit('message', m);
    },
    onError: () => {},
  });
  output.on('data', (b) => reader.push(b));
  l.send = (/** @type {any} */ m) => {
    if (l.lose && --l.lose === 0) return false;
    l.sent.push(m);
    if (m.type !== 'file-end') l.most = Math.max(l.most, ++l.out);
    input.write(encode(m));
    return true;
  };
  input.write(encode(message('postbox-to-daemon', 'hello', { version: PROTOCOL_VERSION, token: TOKEN })));
  await new Promise((ok) => l.once('message', ok));
  const needs = new Set();
  const hosts = {
    ensureWelcome: async () => ({}),
    link: () => l,
    need: (/** @type {string} */ _h, /** @type {symbol} */ why) => needs.add(why),
    release: (/** @type {string} */ _h, /** @type {symbol} */ why) => needs.delete(why),
  };
  return { home, p, l, hosts, needs, drop: (/** @type {number} */ n) => (l.lose = n + 1), mute: (/** @type {number} */ n) => (l.mute = n + 1) };
}
