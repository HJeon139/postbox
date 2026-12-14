// A reviewer on a host (#2221, designs/review-state.md, “An ask that comes to nothing”): Postbox starts again while it
// reads, its turn is attached under an id of its own, and the ask it took is settled with it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dismissFailed } from '../server/card-needs.mjs';
import * as arrange from './arrange.mjs';
import { rig, running, settled, sleep, starts, startUp, until } from './remote-turns-helpers.mjs';

const REVIEW = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.', required: ['coder'] };
const reads = (/** @type {any} */ r, /** @type {string} */ turn) => r.d.received.filter((/** @type {any} */ m) => m.type === 'read' && m.turn === turn).length;

/** The review’s author, on this computer, and what its turns are given. @param {any} r */
function author(r) {
  /** @type {any[]} */
  const got = [];
  r.rt.adapters.register({ name: 'mock', deliver: async (/** @type {any} */ _se, /** @type {any} */ m) => void got.push(m) });
  const p = arrange.persona(r.rt, 'lead') ?? r.rt.createPersona({ handle: 'lead', backend: 'mock' });
  return { se: r.rt.ensureSession(r.t.id, p.id), got };
}

/** @coder reading the review on its host, and the host’s turn. */
async function reading() {
  const r = rig();
  const { se } = author(r);
  const shown = r.rt.toolsFor(se.id, arrange.liveTurn(r.rt, se.id)).show_block({ block: REVIEW });
  assert.equal(shown.ok, true, shown.message);
  await until(() => starts(r.d).length === 1 && reads(r, starts(r.d)[0].turn) > 0, 'the review’s turn on the host');
  return { r, turn: starts(r.d)[0].turn };
}

/** Postbox stops and starts again over the same store and host. @param {any} last @param {(next: any) => void} [before] */
async function startedAgain(last, before = () => {}) {
  await last.rt.stopTurns({ graceMs: 0 });
  last.d.drop();
  last.d.connect();
  const r = rig({ store: last.store, d: last.d });
  const { got } = author(r);
  before(r);
  startUp(r);
  return { r, got };
}

const review = (/** @type {any} */ r) => r.store.items(r.t.id).find((/** @type {any} */ i) => i.block?.id === 'plan');
const asked = (/** @type {any} */ r) => review(r).asked[r.se().personaId];
const ask = (/** @type {any} */ r) => r.rt.delivery.inbox(r.se().id).find((/** @type {any} */ e) => e.source === 'rereview');
const told = (/** @type {any[]} */ got) => got.filter((m) => m.event?.action === 'no_review').length;

for (const times of [1, 2])
  test(`3a.24 a host’s review, ${times > 1 ? 'attached again after each of two restarts' : 'attached again after a restart'}, that ends with no word is told of once`, async () => {
    let { r, turn } = await reading();
    /** @type {any[]} */
    let got = [];
    for (let i = 0; i < times; i++) {
      const before = reads(r, turn);
      ({ r, got } = await startedAgain(r));
      await until(() => reads(r, turn) > before, 'the attach’s read');
      assert.deepEqual([told(got), asked(r)], [0, 'waits'], 'it still reads');
    }
    r.d.end(turn);
    await settled(r);
    await until(() => told(got) > 0, 'the author to hear');
    await settled(r);
    assert.deepEqual([told(got), asked(r), ask(r).state], [1, 'unanswered', 'delivered']);
    assert.equal(starts(r.d).length, 1, 'attached, not asked again');
  });

test('3a.24 interrupted on its host and gone on by itself, it still reads: dismissing the interrupted reply tells nobody yet', async () => {
  const r = rig();
  const { se, got } = author(r);
  r.rt.toolsFor(se.id, arrange.liveTurn(r.rt, se.id)).show_block({ block: REVIEW });
  await until(() => starts(r.d).length === 1 && reads(r, starts(r.d)[0].turn) > 0, 'the review’s turn on the host');
  r.d.interrupt(starts(r.d)[0].turn);
  await until(() => starts(r.d).length === 2 && reads(r, starts(r.d)[1].turn) > 0, 'it to go on');
  const failed = r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');
  dismissFailed(r.rt, r.t.id, failed.id);
  assert.deepEqual([told(got), asked(r)], [0, 'waits']);
  r.d.end(starts(r.d)[1].turn);
  await until(() => told(got) > 0, 'the author to hear');
  await settled(r);
  assert.equal(told(got), 1);
});

test('3a.24 a turn started before Postbox kept whose ask it took is settled too', async () => {
  const { r: first, turn } = await reading();
  const { r, got } = await startedAgain(first, (next) => {
    const { took, ...origin } = next.se().remoteTurn.origin;
    assert.ok(took);
    arrange.setSession(next.rt, next.se().id, { remoteTurn: { ...next.se().remoteTurn, origin } });
  });
  await until(() => reads(r, turn) > 1, 'the attach’s read');
  r.d.end(turn);
  await until(() => told(got) > 0, 'the author to hear');
  await settled(r);
  assert.deepEqual([told(got), ask(r).state], [1, 'delivered']);
});

test('3a.24 a reviewer moved off its host while Postbox was away can’t be attached: the author is told once', async () => {
  const first = await reading();
  const { r, got } = await startedAgain(first.r, (next) => {
    const p = next.rt.personas.forSession(next.se());
    next.store.emit('persona', { ...p, backend: 'mock', remote: null });
  });
  await until(() => told(got) > 0, 'the author to hear');
  await settled(r);
  assert.deepEqual([told(got), asked(r), ask(r).state], [1, 'unanswered', 'delivered']);
});

test('an author on a host sends two versions of its app: the review is revised at once, and its reviewer is asked once, as the turn ends', async () => {
  const r = rig();
  const { got } = author(r);
  const turn = await running(r);
  const call = async (/** @type {string} */ name, /** @type {any} */ args) => {
    const id = r.d.tool(turn, name, args);
    await until(() => r.d.received.some((/** @type {any} */ m) => m.id === id && m.type !== 'read'), `${name}’s answer`);
  };
  const app = (/** @type {string} */ v) => ({ id: 'one', title: 'One', code: `<p>${v}</p>` });
  await call('show_app', app('v1'));
  await call('show_block', { block: { ...REVIEW, format: 'app', content: undefined, appId: 'one', required: ['lead'] } });
  const asks = () => got.filter((m) => m.event?.action === 'rereview').map((m) => m.event.revision);
  await until(() => asks().length === 1, 'the first ask');
  await until(() => r.rt.running.all().length === 1, 'its turn to end');
  for (const v of ['v2', 'v3']) await call('update_app', app(v));
  assert.equal(review(r).revision, 3);
  assert.equal(asks().length, 1, 'the author still works on it');
  r.d.end(turn);
  await until(() => asks().length > 1, 'the ask as the turn ends');
  await sleep(20);
  assert.deepEqual(asks(), [1, 3]);
});
