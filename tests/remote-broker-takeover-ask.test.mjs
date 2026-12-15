// Asked calls across a takeover (#612), where no hello is what settles them: one still being written down when the
// other Postbox takes over, and one on a daemon whose Postboxes send no `instance`.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createDaemon } from '../server/remote/host/daemon.mjs';
import { encode, hostPaths, MESSAGE_FILE, message, PROTOCOL_VERSION, TURN_FILES } from '../shared/remote-protocol.mjs';
import { readMessages } from './fake-daemon.mjs';
import { socketShim } from './remote-broker-daemon-setup.mjs';
import { BOOT, connectShim, makeBroker, makeHome, TOKEN, until, VERSION } from './remote-broker-fixtures.mjs';
import { holdingIo, reached } from './remote-settle-io.mjs';
import { hostHome } from './socket-base.mjs';

const ME = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);

test('#612 an ask paused in admission is refused as taken over when it resumes under another Postbox', async () => {
  const h = makeHome();
  try {
    h.turn('t1');
    let cur = ME;
    await makeBroker(h, { driverInstance: () => cur }).b.starting('t1', ME);
    const holdCall = holdingIo((c) => c.kind === 'appendFile' && c.path.endsWith(TURN_FILES.tools));
    const k = makeBroker(h, { io: holdCall.io, driverInstance: () => cur });
    await k.b.load([{ turn: 't1', state: 'running' }]);
    const s = connectShim(k.b, 't1');
    await s.next('welcome');
    const pending = s.call('a_race', 'search_assets', { query: 'race' });
    pending.catch(() => {});
    await reached(holdCall);
    cur = OTHER;
    holdCall.release();
    await until(() => s.got.some((m) => m.type === 'result' && m.id === 'a_race') || k.sent.some((m) => m.type === 'tool' && m.id === 'a_race'), 'a_race');
    assert.equal(
      k.sent.some((m) => m.type === 'tool' && m.id === 'a_race'),
      false,
      'the ask isn’t sent to OTHER',
    );
    const res = await pending;
    assert.equal(res.ok, false);
    assert.match(res.text, /Another Postbox took over this host/);
  } finally {
    await h.done();
  }
});

/** A daemon on a temp home, with Postboxes that say hello as each test tells them. */
async function keylessDaemon() {
  const home = hostHome('pbkeyless-');
  const p = hostPaths(home, VERSION);
  mkdirSync(p.root, { recursive: true, mode: 0o700 });
  writeFileSync(p.token, TOKEN, { mode: 0o600 });
  const work = join(home, 'work');
  mkdirSync(work);
  const daemon = createDaemon({
    home,
    version: VERSION,
    logind: () => ({ killUserProcesses: null, linger: null }),
    async launchRunner(o) {
      writeFileSync(o.paths.turn(o.turn, TURN_FILES.runner), JSON.stringify({ turn: o.turn, version: VERSION, pid: 5001, bootId: BOOT, startTime: 1 }));
      return { pid: 5001, scoped: false, lingerOff: false };
    },
    askRunner: async () => true,
    proc: { sameProcess: async () => true, bootId: () => null, toolGroups: () => [], liveGroups: () => [] },
    findPrograms: async () => ({
      node: { path: '/usr/bin/node', version: 'v22.12.0' },
      harnesses: [{ name: 'claude-code', path: '/usr/bin/claude', version: '2.1.300', looked: [] }],
      problems: [],
    }),
    probeLoginPath: async () => ({ ok: false, why: 'test' }),
    kill: () => {},
    log: () => {},
  });
  await daemon.start();
  const open = (extra = {}) => {
    const input = new PassThrough();
    const output = new PassThrough();
    daemon.connect({ input, output });
    const msgs = readMessages(output);
    const send = (type, body = {}) => input.write(encode(message('postbox-to-daemon', type, body)));
    send('hello', { version: PROTOCOL_VERSION, token: TOKEN, ...extra });
    return { msgs, send };
  };
  const shim = async () => {
    const s = socketShim(daemon);
    s.shimSend('hello', { token: readFileSync(p.turn('t1', TURN_FILES.shimToken), 'utf8'), turn: 't1', shim: 'k'.repeat(32) });
    await until(() => s.got.find((m) => m.type === 'welcome'), 'shim welcome');
    return s;
  };
  const done = async () => {
    await daemon.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  };
  return { work, open, shim, done };
}

test('#612 a takeover by a Postbox that sends no instance still refuses a parked ask', async () => {
  const k = await keylessDaemon();
  try {
    const a = k.open();
    await a.msgs.next('welcome');
    a.send('start', { turn: 't1', harness: 'claude-code', folder: k.work, argv: [], env: {}, stdin: 'file', files: [{ name: MESSAGE_FILE, text: '{}\n' }] });
    await a.msgs.next('started');
    const s = await k.shim();
    s.shimSend('call', { id: 'a1', name: 'search_assets', args: { query: 'x' } });
    await a.msgs.next('tool');
    const b = k.open({ takeover: true });
    await b.msgs.next('welcome');
    await until(() => s.got.some((m) => m.type === 'result' && m.id === 'a1') || b.msgs.messages.some((m) => m.type === 'tool' && m.id === 'a1'), 'a1');
    assert.equal(
      b.msgs.messages.some((m) => m.type === 'tool' && m.id === 'a1'),
      false,
      'a parked ask isn’t resent to the taker',
    );
    const r = s.got.find((m) => m.type === 'result' && m.id === 'a1');
    assert.equal(r?.ok, false);
    assert.match(r?.text ?? '', /Another Postbox took over this host/);
  } finally {
    await k.done();
  }
});

test('#612 a relay taking over leaves a parked ask for the Postbox it speaks for', async () => {
  const k = await keylessDaemon();
  try {
    const a = k.open({ instance: ME });
    await a.msgs.next('welcome');
    a.send('start', { turn: 't1', harness: 'claude-code', folder: k.work, argv: [], env: {}, stdin: 'file', files: [{ name: MESSAGE_FILE, text: '{}\n' }] });
    await a.msgs.next('started');
    const s = await k.shim();
    s.shimSend('call', { id: 'a1', name: 'search_assets', args: { query: 'x' } });
    await a.msgs.next('tool');
    const relay = k.open({ instance: `relay_${'c'.repeat(40)}`, takeover: true });
    await relay.msgs.next('welcome');
    assert.equal((await relay.msgs.next('tool')).id, 'a1');
    assert.equal(
      s.got.some((m) => m.type === 'result' && m.id === 'a1'),
      false,
    );
  } finally {
    await k.done();
  }
});
