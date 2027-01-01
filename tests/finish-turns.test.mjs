// Postbox finishes before it stops (#2898, server/finish-turns.mjs; designs/architecture/live-update.md): the turns
// under way end by themselves, what comes meanwhile waits in the inbox, and the next start gives it, once.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishTurns, underWay } from '../server/finish-turns.mjs';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { Runtime } from '../server/runtime.mjs';
import * as arrange from './arrange.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, until } from './live-process-room.mjs';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';

const POLL = { everyMs: 5 };
const givenTo = (f, se, text) => f.adapter.calls.filter((c) => c.sessionId === se.id && c.parts.some((m) => m.text === text)).length;

/** The next Postbox on the same store, as after a restart. */
function restart(f) {
  const rt = new Runtime({ store: f.store, adapters: f.rt.adapters, config: f.rt.config });
  f.adapter.rt = rt;
  settleInterrupted(rt);
  rt.rearmSchedules();
  rt.drainAll();
  return rt;
}

/** A promise, and whether it has settled. @param {Promise<any>} p */
function watched(p) {
  const w = { p, done: false };
  void p.then(() => {
    w.done = true;
  });
  return w;
}

test('a turn under way ends by itself, and what it was asked isn’t given again after the start', async () => {
  const f = setup();
  const work = held();
  f.adapter.next.push(work.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  const finished = watched(finishTurns(f.rt, POLL));
  await sleep(30);
  assert.equal(finished.done, false, 'it waits for the turn');
  work.release();
  await finished.p;
  await f.rt.stopTurns({ graceMs: 50 });
  const rt = restart(f);
  await settle(rt);
  assert.equal(givenTo(f, f.beta, '@beta the task'), 1);
  assert.equal(f.store.items(f.t.id).filter((i) => i.kind === 'agent' && i.status === 'stopped').length, 0, 'no reply was cut off');
});

test('messages that come while it finishes start no turn, and the next start gives each once', async () => {
  const f = setup();
  const work = held();
  f.adapter.next.push(work.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  const finished = finishTurns(f.rt, POLL);
  f.rt.sendMessage(f.t.id, { text: '@alpha for an idle agent' });
  f.rt.sendMessage(f.t.id, { text: '@beta for the one at work' });
  arrange.fireWake(f.rt, f.rt.schedule(f.alpha.id, { inMs: 60_000, note: 'look at the build' }).id);
  await sleep(20);
  assert.equal(arrange.running(f.rt, f.alpha.id), false, 'the idle agent starts nothing');
  work.release();
  await finished;
  assert.equal(f.adapter.calls.length, 1, 'only the turn that was under way ran');
  await f.rt.stopTurns({ graceMs: 50 });
  const rt = restart(f);
  await sleep(30);
  await settle(rt);
  assert.equal(givenTo(f, f.alpha, '@alpha for an idle agent'), 1);
  assert.equal(givenTo(f, f.beta, '@beta for the one at work'), 1);
  const woken = f.adapter.calls.filter((c) => c.sessionId === f.alpha.id && JSON.stringify(c.message).includes('look at the build'));
  assert.equal(woken.length, 1, 'the scheduled wake fires once');
  assert.ok(
    f.rt.delivery.inbox(f.alpha.id).every((e) => !e.resend && !e.shutdownTurn),
    'nothing was given before',
  );
});

test('a turn that only waits on a permission card doesn’t hold the stop', async () => {
  const f = setup();
  f.adapter.next.push(async (c) => c.askPermission({ tool: 'Bash', input: { command: 'x' }, summary: 'run x' }));
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(10);
  assert.equal(arrange.permissionWaits(f.rt), 1);
  await finishTurns(f.rt, POLL);
  assert.ok(arrange.running(f.rt, f.beta.id), 'its turn still waits');
  await f.rt.stopTurns({ graceMs: 50 });
});

test('a turn Claude Code opens to report a job while it finishes is waited for', { timeout: 15_000 }, async () => {
  let resume = () => {};
  const paused = new Promise((go) => {
    resume = () => go(undefined);
  });
  const r = room(['background-done', 'block'], { pauseAfter: 36, resume: paused });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0]?.paused && r.rt.turns.has(r.se.id), 'Claude Code opened a turn of its own');
  const finished = watched(finishTurns(r.rt, POLL));
  await sleep(30);
  assert.equal(finished.done, false);
  resume();
  await finished.p;
  const said = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent');
  assert.ok(
    said.some((/** @type {any} */ i) => /The background command finished with exit code 0/.test(i.text)),
    'its report is in the room',
  );
});

test('a turn on a host isn’t waited for: it runs on there through the restart', async () => {
  const f = setup();
  const work = held();
  f.adapter.next.push(work.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the task' });
  await sleep(5);
  const turn = /** @type {any} */ (arrange.liveTurn(f.rt, f.beta.id));
  turn.remote = { hostId: 'h1' };
  await finishTurns(f.rt, POLL);
  turn.remote = null;
  work.release();
  await settle(f.rt);
});

/** An agent that waits on a foreground subagent, held where the subagent works. */
async function waitsOnSubagent() {
  let resume = () => {};
  const paused = new Promise((go) => {
    resume = () => go(undefined);
  });
  const r = room([fixture('subagent-moved').slice(0, 24), 'block'], { pauseAfter: 12, resume: paused });
  r.rt.sendMessage(r.t.id, { text: '@coder have a subagent run the job, and wait for it' });
  await until(() => r.spawned[0]?.paused, 'its subagent works');
  const asked = () => r.spawned[0].stdin.split('\n').filter((/** @type {string} */ l) => l.includes('"background_tasks"')).length;
  return { ...r, resume, asked };
}

test('a message that comes while it finishes doesn’t cut short the subagent its agent waits on', { timeout: 15_000 }, async () => {
  const r = await waitsOnSubagent();
  void finishTurns(r.rt, POLL);
  r.rt.sendMessage(r.t.id, { text: '@coder what is 17 times 23?' });
  await sleep(30);
  assert.equal(r.asked(), 0, 'the subagent isn’t moved to the background for a message that waits anyway');
  await r.rt.stopTurns({ graceMs: 50 });
});

test('a subagent that works on in the background is waited for, once its turn has ended', { timeout: 15_000 }, async () => {
  const r = await waitsOnSubagent();
  r.rt.sendMessage(r.t.id, { text: '@coder what is 17 times 23?' });
  await until(() => r.asked() === 1, 'the subagent is moved to the background');
  const finished = watched(finishTurns(r.rt, POLL));
  r.resume();
  await until(() => !r.rt.turns.has(r.se.id), 'the turn has ended');
  await sleep(30);
  assert.equal(finished.done, false);
  await r.rt.stopTurns({ graceMs: 50 });
  await finished.p;
});

test('what a stop now would cut off, by what each agent does', () => {
  const now = (/** @type {{ turn?: any, cards?: any[], held?: any }} */ { turn, cards = [], held }) =>
    underWay({
      s: { sessions: { a: { handle: 'ann' } } },
      permissionWaits: new Map(cards.map((c, i) => [i, { sessionId: 'a', ...c }])),
      running: { all: () => (turn ? [{ sessionId: 'a', ...turn }] : []), executions: new Map(held ? [['a', { control: { holding: () => held } }]] : []) },
    }).length;
  const bySubagent = { process: {} };
  assert.equal(now({ turn: {} }), 1, 'a turn');
  assert.equal(now({ turn: {}, cards: [{}] }), 0, 'a turn that waits on its card');
  assert.equal(now({ turn: {}, cards: [bySubagent] }), 1, 'a turn whose subagent waits on a card');
  assert.equal(now({ held: { subagents: 0, looping: false, owed: 1 } }), 1, 'a report owed, before its turn opens');
  assert.equal(now({ held: { subagents: 1, looping: false, owed: 0 } }), 1, 'a background subagent');
  assert.equal(now({ held: { subagents: 1, looping: false, owed: 0 }, cards: [bySubagent] }), 0, 'one that waits on a card');
  assert.equal(now({ held: { subagents: 0, looping: true, owed: 0 } }), 0, 'a /loop between wakeups');
});
