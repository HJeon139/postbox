// A Codex agent on a host whose thread an earlier turn there still holds (#2081): Codex refuses the next turn’s
// thread/resume with “already has an active writer”. Through the runtime: the real Runtime and CodexAdapter over
// tests/fake-daemon.mjs, with Codex’s app-server answered as tests/codex-remote-fixture.mjs does, its writer lock on.
// The next turn takes the thread back only from a turn Postbox started for this agent and is already stopping there;
// any other holder is named, never stopped.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { sendStop } from '../server/remote/turns-stops.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { codexOnHost, RECORDED } from './codex-remote-fixture.mjs';
import { createFakeDaemon } from './fake-daemon.mjs';
import { fakeHosts, forbidden, HOST, starts, until, VERSION } from './remote-turns-helpers.mjs';

/** How a stop the host carries out ends the turn there. */
const KILLED = { code: null, signal: 'SIGKILL' };

/**
 * A runtime on one host whose Codex turns complete and whose stops never reach their app-server (stopExit: null), so
 * each turn’s app-server stays, holding its thread, until a test lets the daemon’s stop work (`d.stopExit = KILLED`).
 * Every agent’s thread is the fixture’s one thread. `lines` is what Codex says of each turn from now on: emptied, a
 * turn never completes. `played` answers a Codex request in its place, as codexOnHost’s does.
 * @param {import('node:test').TestContext} t @param {{ stopExit?: any, played?: (req: any) => string[] | null, stopMs?: number }} [o]
 *   stopMs: how long a stop, and a take-back’s, waits for the host
 */
function room(t, { stopExit = null, played = undefined, stopMs = 100 } = {}) {
  const d = createFakeDaemon({ autoEnd: false, lines: [], stopExit });
  const hosts = fakeHosts(d);
  const f = forbidden();
  const own = { workRoot: '/tmp/pb-remote-never', spawnImpl: f.spawnImpl, kill: f.kill, listProcesses: f.listProcesses };
  const store = new Store(null);
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry()
      .register(new ClaudeCodeAdapter({ bin: 'claude', ...own }))
      .register(new CodexAdapter({ bin: 'codex', ...own, remoteStopMs: stopMs }), { here: false }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, build: { version: VERSION } },
    hosts,
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const host = rt.addHost({ name: HOST });
  const lines = RECORDED.slice(3);
  const app = codexOnHost(d, { turnLines: lines, writer: true, ...(played ? { played } : {}) });
  t.after(() => app.stop());
  /** A Codex agent on the host, in a conversation of its own, or one more conversation of `persona`. */
  const agent = (handle, persona = rt.createPersona({ handle, backend: 'codex', remote: { hostId: host.id } })) => {
    const th = rt.createThread({ projectId: 'p1', title: handle, personaIds: [persona.id] });
    return {
      persona,
      thread: th,
      se: () => arrange.sessionsIn(rt, th.id)[0],
      replies: () => store.items(th.id).filter((i) => i.kind === 'agent'),
    };
  };
  return { d, rt, hosts, f, app, lines, agent };
}

/** Sends a message and waits for its reply to end, the server log kept quiet. @param {any} a @param {any} rt @param {string} text */
async function turn(rt, a, text) {
  const before = a.replies().length;
  const log = console.error;
  console.error = () => {};
  try {
    rt.sendMessage(a.thread.id, { text });
    await until(() => a.replies().length > before && !['streaming', 'queued'].includes(a.replies().at(-1).status), `the reply to “${text}”`, 3000);
  } finally {
    console.error = log;
  }
  return a.replies().at(-1);
}

/** The stops sent besides those of the last turn started, the one refused, whose own app-server stops as it ends. */
const othersThan = (r) => r.d.stops.filter((/** @type {string} */ turn) => turn !== starts(r.d).at(-1).turn);

/** An agent whose first turn completed and left its app-server there, holding the thread: that host turn. */
async function leftOver(r, a) {
  assert.equal((await turn(r.rt, a, 'Say hello.')).status, 'done');
  const left = starts(r.d).at(-1).turn;
  assert.deepEqual(
    a.se().remoteTurn.stopping.map((/** @type {any} */ s) => s.turn),
    [left],
    'Postbox is still stopping it',
  );
  return left;
}

test('#2081: the next turn takes the thread back from the agent’s own earlier turn whose stop never reached the host, and runs', async (t) => {
  const r = room(t);
  const a = r.agent('far');
  const left = await leftOver(r, a);
  r.d.stopExit = KILLED; // the daemon’s stop works from here on
  const reply = await turn(r.rt, a, 'Again.');
  assert.equal(reply.status, 'done', `the second turn runs: ${reply.error ?? ''}`);
  const next = starts(r.d).at(-1).turn;
  assert.notEqual(next, left);
  assert.ok(r.d.turns.get(left).exit, 'the left-over turn ended');
  assert.deepEqual([...new Set(r.d.stops)].sort(), [left, next].sort(), 'only the agent’s own turns were stopped');
  assert.deepEqual(r.f.calls, []);
});

test('#2081: a left-over turn whose host never confirms the stop isn’t waited for past the deadline: the turn fails naming it', async (t) => {
  const r = room(t);
  const a = r.agent('far');
  const left = await leftOver(r, a);
  const stopsBefore = r.d.stops.length;
  const reply = await turn(r.rt, a, 'Again.');
  assert.equal(reply.status, 'failed');
  assert.ok(reply.error.includes(`~/.postbox-remote/turns/${left}`), reply.error);
  assert.match(reply.error, /hadn’t confirmed/);
  const own = starts(r.d).at(-1).turn;
  assert.ok(r.d.stops.slice(stopsBefore).includes(left), 'the stop went again');
  assert.deepEqual(new Set(r.d.stops), new Set([left, own]), 'and only to the agent’s own turns: the left-over, and the refused turn’s as it ended');
});

test('#2081: a turn of the same agent still running in another conversation holds the thread: it’s named, and never stopped', async (t) => {
  const r = room(t, { stopExit: KILLED });
  const a = r.agent('far');
  assert.equal((await turn(r.rt, a, 'Say hello.')).status, 'done');
  // Its other conversation’s turn opens the thread, and runs on.
  const b = r.agent('far-2', a.persona);
  r.lines.length = 0;
  r.rt.sendMessage(b.thread.id, { text: 'Work.' });
  await until(() => b.se()?.remoteTurn?.state === 'running' && r.app.writers.get('thr_postbox_1') === b.se().remoteTurn.turn, 'its turn holds the thread');
  const running = b.se().remoteTurn.turn;
  const reply = await turn(r.rt, a, 'Again.');
  assert.equal(reply.status, 'failed');
  assert.ok(reply.error.includes(running), reply.error);
  assert.match(reply.error, /still running/);
  assert.ok(!r.d.stops.includes(running), 'the running turn was never stopped');
  assert.deepEqual(othersThan(r), [starts(r.d)[0].turn], 'only each of this agent’s ended turns was');
  assert.equal(r.d.turns.get(running).exit, null);
  assert.equal(b.se().remoteTurn.state, 'running');
});

test('#2081: another agent’s left-over turn holds the thread: it’s named, and this agent’s turn never stops it', async (t) => {
  const r = room(t, { stopExit: KILLED });
  const a = r.agent('far');
  assert.equal((await turn(r.rt, a, 'Say hello.')).status, 'done');
  r.d.stopExit = null;
  const b = r.agent('near');
  const left = await leftOver(r, b);
  const stopsBefore = [...r.d.stops];
  const reply = await turn(r.rt, a, 'Again.');
  assert.equal(reply.status, 'failed');
  assert.ok(reply.error.includes(left), reply.error);
  assert.match(reply.error, /@near/);
  assert.deepEqual(othersThan(r), stopsBefore, 'nothing but the refused turn’s own was stopped');
  assert.equal(r.d.turns.get(left).exit, null);
});

test('#2081: a holder Postbox didn’t start is never stopped: the turn says no turn of Postbox’s holds the thread', async (t) => {
  const r = room(t, { stopExit: KILLED });
  const a = r.agent('far');
  assert.equal((await turn(r.rt, a, 'Say hello.')).status, 'done');
  r.app.writers.set('thr_postbox_1', 'not-postbox');
  const stopsBefore = [...r.d.stops];
  const reply = await turn(r.rt, a, 'Again.');
  assert.equal(reply.status, 'failed');
  assert.match(reply.error, /didn’t start/);
  assert.deepEqual(othersThan(r), stopsBefore, 'nothing but the refused turn’s own was stopped');
});

test('#2081: the host drops while the next turn takes the thread back: only the left-over turn is asked to stop, again once it’s back', async (t) => {
  const r = room(t);
  const a = r.agent('far');
  const left = await leftOver(r, a);
  const stopsBefore = r.d.stops.length;
  const log = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = log;
  });
  r.rt.sendMessage(a.thread.id, { text: 'Again.' });
  await until(() => r.d.stops.slice(stopsBefore).includes(left), 'the take-back’s stop of the left-over turn');
  r.hosts.theLink.giveUp();
  r.d.stopExit = KILLED;
  r.hosts.theLink.reconnect();
  await until(() => r.d.turns.get(left).exit, 'the left-over turn’s end, once the host is back', 3000);
  const own = starts(r.d).at(-1).turn;
  console.error = log;
  await until(() => !['streaming', 'queued'].includes(a.replies().at(-1).status), 'the new turn’s end', 3000);
  // As for any turn whose link gives up: it fails, and is attached again once the host is back.
  assert.equal(a.replies().at(-1).status, 'failed');
  assert.equal(a.se().remoteTurn.state, 'lost');
  assert.ok(
    r.d.stops.every((x) => x === left || x === own),
    'only the agent’s own turns were stopped: the left-over, and the new one’s as it ended',
  );
});

test('#2081: with nothing left over, the next turn resumes the thread as before', async (t) => {
  const r = room(t, { stopExit: KILLED });
  const a = r.agent('far');
  assert.equal((await turn(r.rt, a, 'Say hello.')).status, 'done');
  assert.equal((await turn(r.rt, a, 'Again.')).status, 'done');
  const [one, two] = starts(r.d).map((s) => s.turn);
  assert.deepEqual(r.d.stops, [one, two], 'each turn’s own stop, once');
  assert.deepEqual(r.f.calls, []);
});

test('#2081: Codex refuses the thread again after the take-back, as another turn of the agent opened it meanwhile: that turn is named, and nothing is taken back twice', async (t) => {
  // The take-back’s resume is held back until the agent’s turn in its other conversation has opened the thread.
  const resumes = [];
  const played = (/** @type {any} */ req) => (req.method === 'thread/resume' && resumes.push(req) === 2 ? [] : null);
  const r = room(t, { stopExit: KILLED, played });
  const a = r.agent('far');
  assert.equal((await turn(r.rt, a, 'Say hello.')).status, 'done');
  r.d.stopExit = null;
  const b = r.agent('far-2', a.persona);
  const left = await leftOver(r, b);
  r.d.stopExit = KILLED;
  const log = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = log;
  });
  const before = b.replies().length;
  r.rt.sendMessage(b.thread.id, { text: 'Again.' });
  await until(() => resumes.length === 2, 'the resume after the take-back');
  const refused = starts(r.d).at(-1).turn;
  assert.ok(r.d.turns.get(left).exit, 'the left-over was taken back');
  r.lines.length = 0;
  r.rt.sendMessage(a.thread.id, { text: 'Work.' });
  await until(() => a.se().remoteTurn?.state === 'running' && r.app.writers.get('thr_postbox_1') === a.se().remoteTurn.turn, 'the other turn holds the thread');
  const running = a.se().remoteTurn.turn;
  const error = { code: -32600, message: 'thread thr_postbox_1 already has an active writer' };
  r.d.append(refused, JSON.stringify({ id: resumes[1].id, error }));
  await until(() => b.replies().length > before && !['streaming', 'queued'].includes(b.replies().at(-1).status), 'the refused turn’s end');
  const reply = b.replies().at(-1);
  assert.equal(reply.status, 'failed');
  assert.ok(reply.error.includes(running), reply.error);
  assert.match(reply.error, /still running/);
  assert.equal(resumes.length, 3, 'no third resume of the refused turn: only the other turn’s');
  assert.ok(!r.d.stops.includes(running), 'the turn that holds it was never stopped');
  assert.equal(a.se().remoteTurn.state, 'running');
});

test('#2081: the left-over’s end is confirmed after Codex refused the thread and before the refusal is read: the turn resumes once more, and runs', async (t) => {
  // The first resume’s answer is held back while the left-over still writes the thread, as Codex refused it then.
  const resumes = [];
  const played = (/** @type {any} */ req) => (req.method === 'thread/resume' && resumes.push(req) === 1 ? [] : null);
  const r = room(t, { played });
  const a = r.agent('far');
  const left = await leftOver(r, a);
  const log = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = log;
  });
  const before = a.replies().length;
  r.rt.sendMessage(a.thread.id, { text: 'Again.' });
  await until(() => resumes.length === 1, 'the first resume');
  const next = starts(r.d).at(-1).turn;
  // The stop goes again, as at a welcome, and this time the host confirms it.
  r.d.stopExit = KILLED;
  sendStop(r.rt.remote, left);
  await until(() => !r.rt.remote.stopping.has(left), 'the left-over’s confirmed end');
  const error = { code: -32600, message: 'thread thr_postbox_1 already has an active writer' };
  r.d.append(next, JSON.stringify({ id: resumes[0].id, error }));
  await until(() => a.replies().length > before && !['streaming', 'queued'].includes(a.replies().at(-1).status), 'the turn’s end');
  assert.equal(a.replies().at(-1).status, 'done', a.replies().at(-1).error ?? '');
  assert.equal(resumes.length, 2, 'one resume more, and no other');
  assert.deepEqual(new Set(r.d.stops), new Set([left, next]), 'only the agent’s own turns were stopped');
});

test('#2081: a left-over whose process outlives its kill isn’t taken back: the turn fails saying so', async (t) => {
  const r = room(t, { stopMs: 1000 });
  const a = r.agent('far');
  const left = await leftOver(r, a);
  const stopsBefore = r.d.stops.length;
  const next = turn(r.rt, a, 'Again.');
  await until(() => r.d.stops.slice(stopsBefore).includes(left), 'the take-back’s stop of the left-over turn');
  r.d.stopExit = KILLED; // the refused turn’s own app-server ends as usual
  r.d.interrupt(left, { unkilled: true });
  const reply = await next;
  assert.equal(reply.status, 'failed');
  assert.match(reply.error, /didn’t end when it was killed/);
  assert.ok(reply.error.includes(`~/.postbox-remote/turns/${left}`), reply.error);
});
