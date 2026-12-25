// A host for tests of what moves over the daemon link (#2592): a real daemon in this process, reached through a stand-in
// for the ssh link that counts the chunks in flight, and can lose a message or hold an answer up.

import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { offer } from '../server/remote/host/daemon-transfer.mjs';
import { createMessageReader, encode, hostPaths, message, PROTOCOL_VERSION } from '../shared/remote-protocol.mjs';
import { inProcessDaemon } from './remote-broker-daemon-setup.mjs';
import { TOKEN, VERSION } from './remote-broker-fixtures.mjs';
import { hostHome } from './socket-base.mjs';

/**
 * The stand-in for the ssh link: what Postbox sends goes to the daemon’s input, and what it answers comes back as
 * 'message'. It counts what’s in flight: messages (`most`), and chunks of bytes either way (`mostBig`), where a put with
 * no bytes, or a read of none, asks only where a transfer stands. `lose`, `mute` and `slow` lose the nth message sent, lose
 * the nth answer, or hold the nth answer up `slowMs` with what comes after it behind it, as one ordered pipe would.
 * @param {PassThrough} input @param {PassThrough} output
 */
function standInLink(input, output) {
  const l = Object.assign(new EventEmitter(), {
    connected: true,
    sent: /** @type {any[]} */ ([]),
    most: 0,
    out: 0,
    lose: 0,
    mute: 0,
    slow: 0,
    slowMs: 0,
    /** chunks of bytes in flight, either way, and the most at once */
    bigOut: 0,
    mostBig: 0,
    /** @type {any[]} what was sent and not yet answered, in order */
    asked: [],
  });
  const ofAnswer = { 'file-took': 'file-put', 'file-chunk': 'file-read' };
  let inOrder = Promise.resolve();
  /** Postbox gets an answer: what it answers stops being in flight. @param {any} m */
  const arrive = (m) => {
    const i = l.asked.findIndex((a) => a.transfer === m.transfer && (m.type === 'file-gone' || a.type === ofAnswer[/** @type {'file-took'} */ (m.type)]));
    if (i >= 0) l.bigOut -= Number(l.asked.splice(i, 1)[0].big);
    l.emit('message', m);
  };
  const reader = createMessageReader('daemon-to-postbox', {
    onMessage: (m) => {
      if (!['file-took', 'file-chunk', 'file-gone'].includes(m.type)) return l.emit('message', m);
      l.out--;
      // An answer lost on the way back, as with a link that drops once the host has written the chunk; or held up,
      // with what comes after it behind it, since the link is one ordered pipe.
      if (l.mute && --l.mute === 0) return;
      const wait = l.slow && --l.slow === 0 ? l.slowMs : 0;
      inOrder = inOrder.then(() => new Promise((ok) => setTimeout(ok, wait))).then(() => arrive(m));
    },
    onError: () => {},
  });
  output.on('data', (b) => reader.push(b));
  l.send = (/** @type {any} */ m) => {
    if (l.lose && --l.lose === 0) return false;
    l.sent.push(m);
    if (m.type === 'file-put' || m.type === 'file-read') {
      l.most = Math.max(l.most, ++l.out);
      const big = m.type === 'file-put' ? m.base64.length > 0 : m.max !== 0;
      l.asked.push({ type: m.type, transfer: m.transfer, big });
      l.mostBig = Math.max(l.mostBig, (l.bigOut += Number(big)));
    }
    input.write(encode(m));
    return true;
  };
  return l;
}

/**
 * A daemon in a temp home, and a host manager whose one link reaches it. `drop(n)` makes the link lose the nth message
 * Postbox sends from then on, as a link that drops before the line leaves. The link counts the chunks in flight.
 * @param {import('node:test').TestContext} t @param {string} [prefix]  its home folder’s
 */
export async function standInHost(t, prefix = 'pbtr-') {
  const home = hostHome(prefix);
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
  const l = standInLink(input, output);
  input.write(encode(message('postbox-to-daemon', 'hello', { version: PROTOCOL_VERSION, token: TOKEN })));
  await new Promise((ok) => l.once('message', ok));
  const hosts = standInHosts({ h1: { l } });
  const { needs } = hosts;
  return { home, p, l, hosts, needs, drop: (/** @type {number} */ n) => (l.lose = n + 1), mute: (/** @type {number} */ n) => (l.mute = n + 1) };
}

/** A host manager over stand-in hosts, by id, with what transfers.mjs and hosts-places.mjs use of the real one. @param {Record<string, { l: any }>} byId */
export function standInHosts(byId) {
  const needs = new Set();
  return {
    needs,
    ensureWelcome: async () => ({}),
    link: (/** @type {string} */ id) => byId[id].l,
    need: (/** @type {string} */ _h, /** @type {symbol} */ why) => needs.add(why),
    release: (/** @type {string} */ _h, /** @type {symbol} */ why) => needs.delete(why),
  };
}

/** The SHA-256 of some bytes. @param {Buffer} b */
export const sum = (b) => createHash('sha256').update(b).digest('hex');

/** A file recorded on the host for Postbox to read, with the size and hash its maker would give. @param {any} d @param {string} path */
export const offered = (d, path) => offer(d, path, { size: readFileSync(path).length, sha256: sum(readFileSync(path)) });

/** A file of `n` random bytes in `dir`. @param {string} dir @param {string} name @param {number} n */
export function file(dir, name, n) {
  const path = join(dir, name);
  writeFileSync(path, randomBytes(n));
  return path;
}

/**
 * What’s left in the hosts’ transfers folders once they empty, or after two seconds. Nothing answers `file-end`
 * (remote-hosts.md, “Postbox and the daemon”), so a host can still be deleting a transfer when the call that sent it returns.
 * @param {...string} dirs
 */
export async function transfersLeft(...dirs) {
  const left = () => dirs.flatMap((dir) => readdirSync(dir));
  for (const end = Date.now() + 2000; left().length > 0 && Date.now() < end; ) await new Promise((ok) => setTimeout(ok, 5));
  return left();
}
