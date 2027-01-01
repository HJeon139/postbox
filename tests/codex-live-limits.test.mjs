// What ends or refuses a Codex app-server that outlived its turn (#1614): its token once its last command ends, an
// approval asked for between turns, and a save that narrows what the agent may do.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callerOf } from '../server/mcp-caller.mjs';
import { updatePersonaGuarded } from '../server/narrow-save.mjs';
import { FIRST, JOB_END, leftRunning, room } from './codex-live-room.mjs';
import { until } from './live-process-room.mjs';

test('#1614 the last command’s end refuses the token before the app-server has exited', async () => {
  const r = await leftRunning();
  const execution = r.rt.running.executionOf(r.se.id);
  assert.ok(callerOf(r.rt, r.se.id, execution.token)?.between, 'good between turns');
  r.servers[0].lingers = true;
  r.servers[0].say(JOB_END);
  await until(() => r.now().jobs.length === 0, 'the command ended');
  assert.equal(r.rt.running.executionOf(r.se.id), execution, 'its process hasn’t gone yet');
  assert.equal(callerOf(r.rt, r.se.id, execution.token), null);
  r.servers[0].lingers = false;
  await until(() => r.servers.length === 2, 'the wake’s turn starts');
});

test('#1614 an approval asked for between turns is refused, and shows no card', async () => {
  const r = await leftRunning();
  const ask = { id: 'ask-1', method: 'item/commandExecution/requestApproval', params: { itemId: 'exec-9', command: 'rm -rf build', cwd: '/tmp' } };
  r.servers[0].say([JSON.stringify(ask)]);
  const answer = () => r.servers[0].seen.find((/** @type {any} */ m) => m.id === 'ask-1');
  await until(() => Boolean(answer()), 'it was answered');
  assert.match(answer().error?.message ?? '', /No turn is running/);
  assert.equal(r.now().state, 'idle');
});

test('#1614 a save from “run everything” to Auto asks first while a command runs', async () => {
  const r = room();
  r.rt.updatePersona(r.persona.id, { permissionMode: 'bypass' });
  r.rt.sendMessage(r.t.id, { text: '@gpt run ./j.sh in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && !r.rt.turns.has(r.se.id), 'the first turn ended');
  assert.throws(
    () => updatePersonaGuarded(r.rt, r.persona.id, { permissionMode: 'auto' }),
    (/** @type {any} */ e) => e.code === 'narrows',
  );
});

test('#1614 a save that narrowed the agent during the first turn ends the app-server with that turn', async () => {
  const r = room({ opening: FIRST.slice(0, -1) });
  r.rt.sendMessage(r.t.id, { text: '@gpt run ./j.sh in the background' });
  await until(() => r.starts(r.servers[0] ?? { seen: [] }).length === 1, 'the first turn runs');
  updatePersonaGuarded(r.rt, r.persona.id, { tools: ['shell'] });
  r.servers[0].say(FIRST.slice(-1));
  await until(() => !r.rt.turns.has(r.se.id) && !r.rt.running.executionOf(r.se.id), 'it ended with its turn');
  assert.deepEqual(r.killed[0], [-r.servers[0].pid, 'SIGINT']);
});
