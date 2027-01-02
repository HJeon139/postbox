// A Codex turn that ends with a command of its own still running (#1614): its app-server runs on, a new message starts a
// turn in it at once, and the command’s end wakes the agent once, with what it printed. Played from the recording in
// tests/fixtures/codex-app-server/background-terminal.jsonl.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexTurned } from '../server/adapters/codex-start.mjs';
import { unheardCommands } from '../server/adapters/codex-unheard.mjs';
import { callerOf } from '../server/mcp-caller.mjs';
import { updatePersonaGuarded } from '../server/narrow-save.mjs';
import { stopTurns } from '../server/shutdown-turns.mjs';
import { FIRST, JOB, JOB_END, leftRunning, room, SECOND, UNHEARD } from './codex-live-room.mjs';
import { sleep, until } from './live-process-room.mjs';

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

test('#1614 a subagent the first turn left working says nothing in a later turn, and doesn’t end it', async () => {
  const threadId = 'subagent-thread';
  const root = JSON.parse(FIRST.at(-1) ?? '{}').params.turn.id;
  const turn = { id: 'subagent-turn', rootTurnId: root, status: 'completed' };
  const line = (/** @type {string} */ method, /** @type {any} */ params) => JSON.stringify({ method, params: { threadId, ...params } });
  const r = await leftRunning({ secondWaits: true, opening: [...FIRST.slice(0, -1), line('turn/started', { turn }), FIRST.at(-1) ?? ''] });
  r.rt.sendMessage(r.t.id, { text: '@gpt a question' });
  await until(() => r.starts(r.servers[0]).length === 2, 'the second turn runs');
  await sleep(10);
  const item = { id: 'subagent-message', type: 'agentMessage', text: 'from the subagent' };
  r.servers[0].say([line('item/completed', { turnId: turn.id, item }), line('turn/completed', { turn }), ...SECOND.slice(1)]);
  await until(() => !r.rt.turns.has(r.se.id), 'the second turn ended');
  const said = r.store.state.items[r.t.id].filter((/** @type {any} */ i) => i.kind === 'agent').map((/** @type {any} */ i) => i.text);
  assert.deepEqual(said, ['reply 2', 'reply 3']);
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

test('#1614 a command that ends while the model writes its last answer, unheard, still wakes the agent once', async () => {
  const r = room({ opening: UNHEARD });
  r.rt.sendMessage(r.t.id, { text: '@gpt run it in the background' });
  await until(() => r.servers.length === 2 && r.starts(r.servers[1]).length === 1, 'the wake started a turn');
  const text = r.starts(r.servers[1])[0].params.input[0].text;
  assert.match(text, /Your background job exec-1 \(`sleep 3; echo it-failed; exit 4`\) has ended\./);
  assert.match(text, /Exit code: 4\n\nThe end of its output:\n\nit-failed/);
  await until(() => !r.rt.turns.has(r.se.id) && !r.rt.running.executionOf(r.se.id), 'that turn ended');
  await sleep(20);
  assert.equal(r.servers.length, 2, 'once');
  assert.deepEqual(r.now().jobs, []);
});

test('#1614 a command whose end the model heard of in the turn wakes no one', () => {
  const unheard = unheardCommands();
  const at = UNHEARD.findIndex((l) => JSON.parse(l).params.item?.id === JOB && JSON.parse(l).method === 'item/completed');
  const counted = UNHEARD.find((l) => JSON.parse(l).method === 'thread/tokenUsage/updated') ?? '';
  // One more request went out after its end, as after a second command: Codex tells the model there.
  for (const l of [...UNHEARD.slice(0, at + 1), counted, ...UNHEARD.slice(at + 1)]) unheard.read(JSON.parse(l));
  assert.deepEqual(unheard.take('turn-1'), []);
});

test('#1614 removing the agent ends the app-server and its command, and its token is refused at once', async () => {
  const r = await leftRunning();
  const { token } = r.rt.running.executionOf(r.se.id);
  assert.ok(callerOf(r.rt, r.se.id, token), 'good between turns');
  r.rt.deletePersona(r.persona.id);
  assert.equal(callerOf(r.rt, r.se.id, token), null);
  await until(() => !r.rt.running.executionOf(r.se.id), 'it exited');
  assert.deepEqual(r.killed[0], [-r.servers[0].pid, 'SIGINT']);
  assert.ok(
    r.killed.some(([pid]) => pid === -700),
    'its command too',
  );
  assert.equal(r.servers.length, 1, 'no wake');
});

test('#1614 a shutdown ends the app-server and its command, refuses its token, and leaves one wake for after the start', async () => {
  const r = await leftRunning();
  const { token } = r.rt.running.executionOf(r.se.id);
  await stopTurns(r.rt, { graceMs: 200 });
  assert.equal(callerOf(r.rt, r.se.id, token), null);
  assert.ok(r.killed.some(([pid]) => pid === -700));
  const wakes = r.rt.delivery.inbox(r.se.id).filter((/** @type {any} */ e) => e.state === 'waiting');
  assert.equal(wakes.length, 1);
  assert.match(wakes[0].message.text, /Postbox shut down while your background work ran/);
  assert.equal(r.servers.length, 1, 'and starts nothing now');
});

test('#1614 the guide says a command left running wakes the agent only where it does', () => {
  const ctx = { persona: { handle: 'gpt', backend: 'codex', tools: ['shell'] }, handles: ['gpt', 'dev'], room: [{ handle: 'dev' }] };
  const here = codexTurned(ctx, null, { kind: 'user', text: 'hi' }, true);
  assert.match(here.guide, /its end wakes you once, with its exit code/);
  assert.match(here.guide, /`mkdir -p \.postbox-output; <command> > \.postbox-output\/<name>\.txt 2>&1`/);
  assert.match(here.message.facts, /The exception is a command you left running/);
  assert.doesNotMatch(here.message.facts, /use here: true and model: "small"/);
  const there = codexTurned(ctx, null, { kind: 'user', text: 'hi' }, false);
  assert.match(there.guide, /what you left running may stop with your turn/);
  assert.match(there.message.facts, /use here: true and model: "small"/);
});

test('#1606 of two Codex jobs whose one shell left matches both, a job’s own Stop signals neither’s', async () => {
  const at = FIRST.findIndex((l) => JSON.parse(l).params?.item?.id === JOB);
  const again = JSON.parse(FIRST[at]);
  again.params.item.id = 'exec-2';
  const r = await leftRunning({ opening: [...FIRST.slice(0, at + 1), JSON.stringify(again), ...FIRST.slice(at + 1)] });
  assert.deepEqual(
    r.now().jobs.map((/** @type {any} */ j) => [j.id, j.command]),
    [
      [JOB, './j.sh'],
      ['exec-2', './j.sh'],
    ],
  );
  await assert.rejects(r.rt.stopJob(r.se.id, JOB), /couldn’t find that job’s process/);
  assert.deepEqual(r.killed, [], 'not the one shell left, which may be the other job’s');
});

/** The first turn with its command run as `command`, left running. @param {string} command */
const running = (command) =>
  FIRST.map((l) => {
    const m = JSON.parse(l);
    if (m.params?.item?.id !== JOB) return l;
    m.params.item.command = `/bin/zsh -lc '${command}'`;
    m.params.item.commandActions = [{ type: 'unknown', command }];
    return JSON.stringify(m);
  });

for (const [job, foreground] of [
  ['npm start > s.log 2>&1', 'node build.js'],
  ['cargo run > c.log', 'git push origin feature'],
]) {
  test(`#1606 a Codex job’s own Stop, once \`${job}\` has gone, signals nothing, not the foreground \`${foreground}\` left`, async () => {
    // The job’s own shell has ended; the one session-leading shell left is a later call’s, which is no job.
    const r = await leftRunning({ opening: running(job), shells: [{ pid: 800, command: foreground }] });
    assert.deepEqual(
      r.now().jobs.map((/** @type {any} */ j) => j.command),
      [job],
    );
    await assert.rejects(r.rt.stopJob(r.se.id, JOB), /couldn’t find that job’s process/);
    assert.deepEqual(r.killed, [], 'the one group left may be a foreground call');
  });
}
