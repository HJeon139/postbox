// A Codex turn that ends with a command of its own still running (#1614): its app-server runs on, a new message starts a
// turn in it at once, and the command’s end wakes the agent once, with what it printed. Played from the recording in
// tests/fixtures/codex-app-server/background-terminal.jsonl.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { codexTurned } from '../server/adapters/codex-start.mjs';
import { updatePersonaGuarded } from '../server/narrow-save.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { sleep, until } from './live-process-room.mjs';
import { tempDir } from './temp-dirs.mjs';

const LINES = readFileSync(new URL('fixtures/codex-app-server/background-terminal.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n');
const NOTES = LINES.filter((l) => JSON.parse(l).method);
const [FIRST_END, SECOND_END] = NOTES.flatMap((l, i) => (JSON.parse(l).method === 'turn/completed' ? [i + 1] : []));
const FIRST = NOTES.slice(0, FIRST_END);
const SECOND = NOTES.slice(FIRST_END, SECOND_END);
const JOB_END = NOTES.slice(SECOND_END);
const JOB = 'exec-1';

/**
 * App-servers for the room: the first plays the recording’s turns, the second turn only as far as its start when
 * `secondWaits`, and later ones answer at once. The command’s shell is process 700, in a group of its own.
 * @param {boolean} secondWaits
 */
function appServers(secondWaits) {
  const servers = /** @type {any[]} */ ([]);
  const killed = /** @type {any[]} */ ([]);
  const spawnImpl = () => {
    const seen = /** @type {any[]} */ ([]);
    const first = servers.length === 0;
    let turns = 0;
    const child = /** @type {any} */ (
      fakeAppServer(seen, {
        hold: first,
        beforeStarted: (/** @type {any} */ c, /** @type {() => void} */ answer) => {
          answer();
          if (!first) return;
          const play = [FIRST, secondWaits ? SECOND.slice(0, 1) : SECOND][turns++] ?? [];
          for (const l of play) c.stdout.write(`${l}\n`);
        },
      })
    );
    child.pid = 515_100 + servers.length; // made up, and never signalled for real (kill below)
    child.say = (/** @type {string[]} */ lines) => child.stdout.write(`${lines.join('\n')}\n`);
    child.seen = seen;
    servers.push(child);
    return child;
  };
  const kill = (/** @type {number} */ pid, /** @type {string | number} */ sig) => {
    const child = servers.find((c) => c.pid === Math.abs(pid));
    if (sig === 0) {
      if (!child || (child.ended && !child.lingers)) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
      return true;
    }
    killed.push([pid, sig]);
    if (child && !child.ended) {
      child.ended = true;
      setImmediate(() => {
        child.stdin.destroy();
        child.emit('exit', null, sig);
        child.emit('close', null, sig);
      });
    }
    return true;
  };
  const listProcesses = async () =>
    servers[0] && !servers[0].ended
      ? [
          { pid: servers[0].pid, ppid: 1, pgid: servers[0].pid, command: 'codex app-server' },
          { pid: 700, ppid: servers[0].pid, pgid: 700, command: '/bin/sh ./j.sh', leads: true },
        ]
      : [{ pid: 700, ppid: 1, pgid: 700, command: '/bin/sh ./j.sh', leads: true }];
  return { servers, killed, spawnImpl: /** @type {any} */ (spawnImpl), kill: /** @type {any} */ (kill), listProcesses };
}

/** A room with @gpt on Codex, on those app-servers. @param {{ secondWaits?: boolean }} [o] */
function room({ secondWaits = false } = {}) {
  const { servers, killed, spawnImpl, kill, listProcesses } = appServers(secondWaits);
  const store = new Store(null);
  const adapter = new CodexAdapter({
    workRoot: tempDir('pb-codex-live-'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    kill: /** @type {any} */ (kill),
    listProcesses,
  });
  const rt = new Runtime({
    store,
    signalProcess: kill,
    listProcesses,
    adapters: new AdapterRegistry().register(adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: tempDir('pb-codex-live-project-') });
  const persona = rt.createPersona({ handle: 'gpt', backend: 'codex', tools: ['shell', 'web.fetch'] });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [persona.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const now = () => store.state.sessions[se.id];
  const starts = (/** @type {any} */ c) => c.seen.filter((/** @type {any} */ m) => m.method === 'turn/start');
  return { rt, store, persona, t, se, servers, killed, now, starts };
}

/** The room once its first turn has ended with its command running. @param {Parameters<typeof room>[0]} [o] */
async function leftRunning(o) {
  const r = room(o);
  r.rt.sendMessage(r.t.id, { text: '@gpt run ./j.sh in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && !r.rt.turns.has(r.se.id), 'the first turn ended, its app-server running on');
  return r;
}

test('#1614 a Codex turn ends with its command running as a job, and the agent is free', async () => {
  const r = await leftRunning();
  assert.deepEqual(r.killed, [], 'nothing was stopped');
  const [job] = r.now().jobs;
  assert.deepEqual([job.id, job.command, job.state], [JOB, './j.sh', 'running']);
  assert.equal(r.now().state, 'idle');
  assert.equal(r.rt.running.busy(r.se.id), false);
});

test('#1614 a new message starts a turn in the running app-server at once, and the command runs on', async () => {
  const r = await leftRunning();
  r.rt.sendMessage(r.t.id, { text: '@gpt a question' });
  await until(() => r.starts(r.servers[0]).length === 2 && !r.rt.turns.has(r.se.id), 'the message had a turn of its own there');
  assert.equal(r.servers.length, 1, 'with no process of its own');
  assert.equal(r.starts(r.servers[0])[1].params.threadId, r.now().backendState.codexThreadId);
  assert.equal(r.servers[0].seen.filter((/** @type {any} */ m) => m.method === 'initialize').length, 1);
  assert.equal(r.now().jobs.length, 1, 'the job is still listed');
  assert.deepEqual(r.killed, []);
  const said = r.store.state.items[r.t.id].filter((/** @type {any} */ i) => i.kind === 'agent').map((/** @type {any} */ i) => i.text);
  assert.deepEqual(said, ['reply 2', 'reply 3']);
});

test('#1614 the command’s end wakes the agent once with its exit code and output, and its app-server is stopped first', async () => {
  const r = await leftRunning();
  const { token } = r.rt.running.executionOf(r.se.id);
  r.servers[0].say(JOB_END);
  await until(() => r.servers.length === 2 && r.starts(r.servers[1]).length === 1, 'the wake started a turn');
  assert.deepEqual(r.killed[0], [-r.servers[0].pid, 'SIGINT']);
  const text = r.starts(r.servers[1])[0].params.input[0].text;
  assert.match(text, /Your background job exec-1 \(`\.\/j\.sh`\) has ended\./);
  assert.match(text, /Exit code: 0\n\nThe end of its output:\n\nstart\ndone-output/);
  assert.notEqual(r.rt.running.executionOf(r.se.id)?.token, token, 'its token went with it');
  await until(() => !r.rt.turns.has(r.se.id) && !r.rt.running.executionOf(r.se.id), 'that turn ended, with no process left');
  await sleep(20);
  assert.equal(r.servers.length, 2, 'and it was woken once');
  assert.deepEqual(r.now().jobs, []);
});

test('#1614 a command that ends during a later turn wakes the agent after it, and the turn shows no step for it', async () => {
  const r = await leftRunning({ secondWaits: true });
  r.rt.sendMessage(r.t.id, { text: '@gpt a question' });
  await until(() => r.starts(r.servers[0]).length === 2, 'the second turn runs');
  await sleep(10);
  r.servers[0].say(JOB_END);
  await until(() => r.now().jobs.length === 0, 'the job ended');
  assert.deepEqual(r.killed, [], 'the turn runs on');
  assert.ok(r.rt.turns.has(r.se.id));
  assert.deepEqual(r.rt.turns.get(r.se.id).steps ?? [], []);
  r.servers[0].say(SECOND.slice(1));
  await until(() => r.servers.length === 2 && r.starts(r.servers[1]).length === 1, 'then it’s woken');
  assert.deepEqual(r.killed[0], [-r.servers[0].pid, 'SIGINT']);
});

test('#1614 a message an app-server started now would run differently for waits, and starts its own once the command ends', async () => {
  const r = await leftRunning();
  r.rt.updatePersona(r.persona.id, { instructions: 'Answer in French.' });
  r.rt.sendMessage(r.t.id, { text: '@gpt a question' });
  await sleep(30);
  assert.equal(r.starts(r.servers[0]).length, 1, 'nothing more was sent to the running one');
  assert.equal(r.rt.turns.has(r.se.id), false);
  r.servers[0].say(JOB_END);
  await until(
    () => r.servers.slice(1).some((c) => r.starts(c).some((/** @type {any} */ m) => /a question/.test(m.params.input[0].text))),
    'it started a process of its own',
  );
});

test('#1614 Stop with no turn running ends the app-server and its command, refuses its token, and wakes no one', async () => {
  const r = await leftRunning();
  const execution = r.rt.running.executionOf(r.se.id);
  r.rt.stop(r.se.id, { by: 'you', jobs: 'stop' });
  assert.equal(execution.retiring, true, 'its token is refused at once');
  await until(() => !r.rt.running.executionOf(r.se.id), 'it exited');
  assert.ok(r.killed.some(([pid]) => pid === -r.servers[0].pid));
  await until(() => r.now().jobs.length === 0, 'its job went with it');
  await sleep(20);
  assert.equal(r.servers.length, 1, 'no wake');
});

test('#1614 Stop that keeps the job leaves its process group running, with a Stop of its own', async () => {
  const r = await leftRunning({ secondWaits: true });
  r.rt.sendMessage(r.t.id, { text: '@gpt a question' });
  await until(() => r.starts(r.servers[0]).length === 2, 'the second turn runs');
  await sleep(10);
  r.rt.stop(r.se.id, { by: 'you', jobs: 'keep' });
  await until(() => !r.rt.running.executionOf(r.se.id) && r.now().jobs[0]?.kept === true, 'the process went and the job was kept');
  assert.equal(r.now().jobs[0].pgid, 700);
  assert.equal(
    r.killed.some(([pid]) => pid === -700),
    false,
    'the job’s group had no signal',
  );
  await r.rt.stopJob(r.se.id, JOB);
  assert.ok(r.killed.some(([pid]) => pid === -700));
  await r.rt.close?.();
});

test('#1614 the next turn waits for the app-server’s whole group, not only the process Postbox started', async () => {
  const r = await leftRunning();
  r.servers[0].lingers = true; // a wrapper exits, and the Codex under it runs on
  r.servers[0].say(JOB_END);
  await until(() => r.servers[0].ended === true, 'it was told to stop');
  await sleep(250);
  assert.equal(r.servers.length, 1, 'no turn beside a process still holding the thread');
  r.servers[0].lingers = false;
  await until(() => r.servers.length === 2, 'then the wake’s turn starts');
});

test('#1614 a job’s own Stop, with no turn running, signals only its process group', async () => {
  const r = await leftRunning();
  await r.rt.stopJob(r.se.id, JOB);
  assert.deepEqual(r.killed, [[-700, 'SIGINT']]);
});

test('#1614 an app-server that ends by itself with a command running wakes the agent and says so', async () => {
  const r = await leftRunning();
  r.servers[0].ended = true;
  r.servers[0].stdin.destroy();
  r.servers[0].emit('exit', 1, null);
  r.servers[0].emit('close', 1, null);
  await until(() => r.servers.length === 2 && r.starts(r.servers[1]).length === 1, 'it’s woken');
  assert.match(r.starts(r.servers[1])[0].params.input[0].text, /Codex ended by itself while your background work ran/);
});

test('#1614 turning Web off asks first, naming the running command, and confirmed, it ends the app-server', async () => {
  const r = await leftRunning();
  assert.throws(
    () => updatePersonaGuarded(r.rt, r.persona.id, { tools: ['shell'] }),
    (/** @type {any} */ e) => e.code === 'narrows' && /j\.sh/.test(e.message),
  );
  updatePersonaGuarded(r.rt, r.persona.id, { tools: ['shell'], confirmStop: true });
  await until(() => !r.rt.running.executionOf(r.se.id), 'it exited');
  assert.deepEqual(r.killed[0], [-r.servers[0].pid, 'SIGINT']);
});

test('#1614 the guide says a command left running wakes the agent only where it does', () => {
  const ctx = { persona: { handle: 'gpt', backend: 'codex', tools: ['shell'] }, handles: ['gpt', 'dev'], room: [{ handle: 'dev' }] };
  const here = codexTurned(ctx, null, { kind: 'user', text: 'hi' }, true);
  assert.match(here.guide, /its end wakes you once, with its exit code/);
  assert.match(here.message.facts, /The exception is a command you left running/);
  assert.doesNotMatch(here.message.facts, /use here: true and model: "small"/);
  const there = codexTurned(ctx, null, { kind: 'user', text: 'hi' }, false);
  assert.match(there.guide, /what you left running may stop with your turn/);
  assert.match(there.message.facts, /use here: true and model: "small"/);
});
