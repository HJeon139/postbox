// The smaller paths a takeover reaches (#612): each place that would otherwise take “a Postbox is attached” to mean
// “this turn’s Postbox is attached”, and the stop that keeps a late queued call its own Postbox’s to refuse.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askStop, stopConfirmed } from '../server/remote/turns-stops.mjs';
import { FIXTURE_PROMPT } from './fake-daemon.mjs';
import { connectShim, makeBroker, makeHome, until } from './remote-broker-fixtures.mjs';
import { holdingIo, journal, reached } from './remote-settle-io.mjs';
import { rig, running, settled } from './remote-turns-helpers.mjs';

const ME = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);

/** A broker with ME’s running turn t1 and its shim; `drive` changes which Postbox is attached. */
async function setup(h, over = {}) {
  h.turn('t1');
  let cur = ME;
  const k = makeBroker(h, { ...over, driverInstance: () => cur });
  await k.b.starting('t1', ME);
  const s = connectShim(k.b, 't1');
  await s.next('welcome');
  const drive = (/** @type {string} */ instance) => {
    cur = instance;
  };
  return { k, s, drive };
}

/** A read sent to ME and not answered yet. */
async function openRead(k, s) {
  s.send('call', { id: 'r1', name: 'read_conversation', args: {} });
  await until(() => k.sent.find((m) => m.type === 'tool' && m.id === 'r1'), 'r1 sent');
}

test('#612 another Postbox’s hello answers an open read on the host instead of being sent it', async () => {
  const h = makeHome();
  try {
    const { k, s, drive } = await setup(h);
    await openRead(k, s);
    drive(OTHER);
    assert.deepEqual(await k.hello(), []);
    await s.next('result', (m) => m.id === 'r1');
  } finally {
    await h.done();
  }
});

test('#612 a read sent again while another Postbox drives is answered on the host', async () => {
  const h = makeHome();
  try {
    const { k, s, drive } = await setup(h);
    await openRead(k, s);
    drive(OTHER);
    await s.call('r1', 'read_conversation', {});
  } finally {
    await h.done();
  }
});

test('#612 a read whose reply couldn’t be written is answered on the host if another Postbox took over meanwhile', async () => {
  const h = makeHome();
  const hold = holdingIo((c) => c.kind === 'appendFile' && String(c.line).includes('"op":"reply"'), { reject: true });
  try {
    const { k, s, drive } = await setup(h, { io: hold.io });
    await openRead(k, s);
    const replying = k.post('reply', { turn: 't1', id: 'r1', ok: true, text: 'from ME' });
    await reached(hold);
    drive(OTHER);
    hold.release();
    assert.equal((await replying).errors[0]?.code, 'internal');
    await s.next('result', (m) => m.id === 'r1');
  } finally {
    await h.done();
  }
});

test('#612 an ask made while another Postbox drives is refused before it’s written down', async () => {
  const h = makeHome();
  try {
    const { s, drive } = await setup(h);
    drive(OTHER);
    const res = await s.call('a1', 'search_assets', { query: 'x' });
    assert.match(res.text, /Another Postbox took over this host/);
    assert.deepEqual(
      journal(h, 't1').filter((r) => r.id === 'a1'),
      [],
    );
  } finally {
    await h.done();
  }
});

test('#612 an expiry kept for a turn’s own Postbox isn’t sent at another’s hello', async () => {
  const h = makeHome();
  try {
    const { k, s, drive } = await setup(h);
    s.send('permission', { id: 'p1', request: FIXTURE_PROMPT });
    await until(() => k.sent.find((m) => m.type === 'prompt'), 'p1 sent');
    drive(OTHER);
    s.send('permission-expired', { id: 'p1', at: 42 });
    await until(() => k.b.pending.expiries.length === 1, 'expiry kept');
    assert.deepEqual(await k.hello(), []);
    drive(ME);
    assert.deepEqual(
      (await k.hello()).map((m) => [m.type, m.id]),
      [['prompt-expired', 'p1']],
    );
  } finally {
    await h.done();
  }
});

test('#612 a queued call that arrives after its turn’s stop was confirmed leaves its agent a notice', async () => {
  const r = rig();
  const next = await running(r);
  const rts = /** @type {any} */ (r.rt).remote;
  askStop(rts, r.se().id, r.host.id, 'canceled-turn', { send: false });
  stopConfirmed(rts, 'canceled-turn');
  r.link.hear({ type: 'tool', turn: 'canceled-turn', id: 'q1', name: 'define_term', args: { term: 'epoch', definition: 'a cut' } });
  await until(() => (r.store.state.inbox[r.se().id] ?? []).some((e) => e.source === 'notice' && /define_term/.test(e.text)), 'the notice');
  r.d.end(next);
  await settled(r);
});
