// The host broker during and after a takeover (#612): turn ownership by Postbox `instance` persisted in tools.jsonl,
// new `read`, `ask`, `queue` and `prompt` calls while another Postbox drives the host, a reconnect after a drop and
// daemon restart, and `#759` relays. remote-broker-takeover-ask.test.mjs has the asked calls’ edge cases.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { encode, hostPaths, MESSAGE_FILE, message, PROTOCOL_VERSION, TURN_FILES } from '../shared/remote-protocol.mjs';
import { FIXTURE_PROMPT, readMessages } from './fake-daemon.mjs';
import { inProcessDaemon, socketShim } from './remote-broker-daemon-setup.mjs';
import { BLOCK, TOKEN, until, VERSION } from './remote-broker-fixtures.mjs';
import { hostHome } from './socket-base.mjs';

const ME = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const RELAY = `relay_${'c'.repeat(40)}`;

function countHellos(daemon) {
  let n = 0;
  const orig = daemon.broker.hello;
  daemon.broker.hello = async (/** @type {any[]} */ ...a) => {
    await orig?.(...a);
    n++;
  };
  return (/** @type {number} */ k) => until(() => n >= k, `hello ${k}`);
}

async function makeRoom() {
  const home = hostHome('pbbto-');
  const p = hostPaths(home, VERSION);
  mkdirSync(p.root, { recursive: true, mode: 0o700 });
  writeFileSync(p.token, TOKEN, { mode: 0o600 });
  const work = join(home, 'work');
  mkdirSync(work);
  const alive = new Set();
  let cur = inProcessDaemon(home, { alive });
  await cur.daemon.start();
  let afterHello = countHellos(cur.daemon);
  const postbox = (extra = {}) => {
    const input = new PassThrough();
    const output = new PassThrough();
    cur.daemon.connect({ input, output });
    const msgs = readMessages(output);
    const send = (type, body = {}) => input.write(encode(message('postbox-to-daemon', type, body)));
    send('hello', { version: PROTOCOL_VERSION, token: TOKEN, ...extra });
    return { input, msgs, send };
  };
  const shim = async (turn = 't1') => {
    const s = socketShim(cur.daemon);
    s.shimSend('hello', { token: readFileSync(p.turn(turn, TURN_FILES.shimToken), 'utf8'), turn, shim: 'k'.repeat(32) });
    await until(() => s.got.find((m) => m.type === 'welcome'), 'shim welcome');
    return s;
  };
  const restart = async () => {
    await cur.daemon.close();
    cur = inProcessDaemon(home, { alive });
    await cur.daemon.start();
    afterHello = countHellos(cur.daemon);
  };
  return {
    p,
    work,
    get daemon() {
      return cur.daemon;
    },
    postbox,
    shim,
    restart,
    afterHello: (/** @type {number} */ k) => afterHello(k),
    async done() {
      await cur.daemon.close();
      rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
    },
  };
}

/** ME’s running turn t1, with a snapshot to read from, and its shim. */
async function startWithSnapshot(r) {
  const first = r.postbox({ instance: ME });
  await first.msgs.next('welcome');
  first.send('snapshot', { turn: 't1', home: 'th', threads: [{ id: 'th', items: [{ id: 'i1', line: 'You: hello', text: 'You: hello' }] }] });
  first.send('start', { turn: 't1', harness: 'claude-code', folder: r.work, argv: [], env: {}, stdin: 'file', files: [{ name: MESSAGE_FILE, text: '{}\n' }] });
  await first.msgs.next('started');
  return r.shim();
}

test('#612 while another Postbox drives the host, the running turn’s new read answers offline, its ask gets the takeover reason, and its queue and prompt wait', async () => {
  const r = await makeRoom();
  try {
    const s = await startWithSnapshot(r);

    const taker = r.postbox({ instance: OTHER, takeover: true });
    await taker.msgs.next('welcome');
    await r.afterHello(2);

    // A new read while OTHER drives answers immediately from t1’s snapshot, never sent to OTHER.
    s.shimSend('call', { id: 'r2', name: 'read_conversation', args: {} });
    await until(
      () => s.got.some((m) => m.type === 'result' && m.id === 'r2') || taker.msgs.messages.some((m) => m.type === 'tool' && m.id === 'r2'),
      'r2 handled',
    );
    assert.equal(
      taker.msgs.messages.some((m) => m.type === 'tool' && m.id === 'r2'),
      false,
      'a read for ME’s turn isn’t sent to OTHER',
    );
    const readRes = s.got.find((m) => m.type === 'result' && m.id === 'r2');
    assert.equal(readRes?.ok, true);
    assert.match(readRes?.text ?? '', /Read offline as of this turn/);

    // A new ask while OTHER drives is refused at once with the takeover reason.
    s.shimSend('call', { id: 'a2', name: 'search_assets', args: { query: 'docs' } });
    const askRes = await until(() => s.got.find((m) => m.type === 'result' && m.id === 'a2'), 'ask refusal');
    assert.equal(askRes.ok, false);
    assert.match(askRes.text, /Another Postbox took over this host/);

    // A new queued call and prompt wait for ME, never sent to OTHER.
    s.shimSend('call', { id: 'q2', name: 'define_term', args: { term: 'k', definition: 'v' } });
    await until(() => s.got.find((m) => m.type === 'result' && m.id === 'q2'), 'queued ack');
    s.shimSend('permission', { id: 'p2', request: FIXTURE_PROMPT });
    await until(() => r.daemon.broker.pending.prompts.length === 1, 'prompt recorded');
    assert.equal(
      taker.msgs.messages.some((m) => m.type === 'tool' || m.type === 'prompt'),
      false,
      'nothing of t1 went to OTHER',
    );

    // When ME takes the host back, both q2 and p2 arrive.
    const back = r.postbox({ instance: ME, takeover: true });
    await back.msgs.next('welcome');
    assert.equal((await back.msgs.next('tool')).id, 'q2');
    assert.equal((await back.msgs.next('prompt')).id, 'p2');
  } finally {
    await r.done();
  }
});

/** ME’s turn with a queued call, an asked call and a prompt all unsettled, then ME’s link dropped and the daemon restarted. */
async function parkAndRestart(r) {
  const first = r.postbox({ instance: ME });
  await first.msgs.next('welcome');
  first.send('start', { turn: 't1', harness: 'claude-code', folder: r.work, argv: [], env: {}, stdin: 'file', files: [{ name: MESSAGE_FILE, text: '{}\n' }] });
  await first.msgs.next('started');
  const s = await r.shim();
  s.shimSend('call', { id: 'q1', name: 'show_block', args: { block: BLOCK } });
  await first.msgs.next('tool');
  s.shimSend('call', { id: 'a1', name: 'search_assets', args: { query: 'x' } });
  await first.msgs.next('tool');
  s.shimSend('permission', { id: 'p1', request: FIXTURE_PROMPT });
  await first.msgs.next('prompt');
  first.input.end();
  await r.restart();
}

test('#612 after a drop and daemon restart, another Postbox connecting settles a parked ask and leaves queued calls, prompts and expiries for the owner', async () => {
  const r = await makeRoom();
  try {
    await parkAndRestart(r);
    const s2 = await r.shim();

    // OTHER connects (no takeover flag needed: no driver is attached).
    const other = r.postbox({ instance: OTHER });
    await other.msgs.next('welcome');
    await r.afterHello(1);
    assert.deepEqual(
      other.msgs.messages.filter((m) => m.type === 'tool' || m.type === 'prompt'),
      [],
      'OTHER’s hello receives none of ME’s calls or prompts',
    );

    // Resending a1 gets the takeover refusal that OTHER’s hello settled and recorded.
    s2.shimSend('call', { id: 'a1', name: 'search_assets', args: { query: 'x' } });
    const a1Res = await until(() => s2.got.find((m) => m.type === 'result' && m.id === 'a1'), 'replayed ask refusal');
    assert.equal(a1Res.ok, false);
    assert.match(a1Res.text, /Another Postbox took over this host/);

    // p1 expires while OTHER drives: OTHER hears no prompt-expired, and ME gets it on return.
    s2.shimSend('permission-expired', { id: 'p1', at: 42 });
    await until(() => r.daemon.broker.pending.expiries.length === 1, 'expiry kept');
    assert.equal(
      other.msgs.messages.some((m) => m.type === 'prompt-expired'),
      false,
    );

    // ME taking back hears both q1 and prompt-expired, and a #759 relay, which speaks for its own driver, hears q1 too.
    const back = r.postbox({ instance: ME, takeover: true });
    await back.msgs.next('welcome');
    assert.equal((await back.msgs.next('tool')).id, 'q1');
    assert.equal((await back.msgs.next('prompt-expired')).id, 'p1');

    const relay = r.postbox({ instance: RELAY, takeover: true });
    await relay.msgs.next('welcome');
    assert.equal((await relay.msgs.next('tool')).id, 'q1');
  } finally {
    await r.done();
  }
});
