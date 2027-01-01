// A command that holds its turn reaches what the agents it works with read (#2648): Codex’s own events through a real
// turn’s context, as Codex, Kiro and Antigravity run a full test run, where a Claude Code agent sends one to the background.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { createCodexMapper } from '../server/adapters/codex.mjs';
import { runningNear } from '../server/agents-running.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { until } from './remote-turns-helpers.mjs';

test('#2648 a helper reads the command its parent’s Codex turn is running, until it ends', async () => {
  const store = new Store(null);
  /** @type {(v?: unknown) => void} */
  let finish = () => {};
  /** @type {any} */
  let mapper = null;
  const item = { id: 'cmd_1', type: 'commandExecution', command: 'cd /work && npm run check' };
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({
      name: 'mock',
      async folderFor() {
        return null;
      },
      async deliver(/** @type {any} */ _session, /** @type {any} */ _message, /** @type {any} */ ctx) {
        mapper = createCodexMapper(ctx);
        mapper.push({ method: 'item/started', params: { item } });
        mapper.push({ method: 'item/commandExecution/outputDelta', params: { itemId: item.id, delta: 'ok 1 - lint\n' } });
        await new Promise((resolve) => {
          finish = resolve;
        });
        mapper.push({ method: 'item/completed', params: { item: { ...item, status: 'completed', exitCode: 0, aggregatedOutput: '' } } });
        // The turn goes on after its command.
        await new Promise((resolve) => {
          finish = resolve;
        });
      },
    }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const p = rt.createPersona({ handle: 'lead' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  const lead = Object.values(store.pending.sessions()).find((/** @type {any} */ se) => se.personaId === p.id);
  store.emit('persona', { id: 'pe_helper', handle: 'calm-swan', backend: 'mock', child: { parent: p.id, by: lead.id } });
  store.emit('session', { id: 'se_helper', personaId: 'pe_helper', handle: 'calm-swan', threadId: t.id });
  rt.sendMessage(t.id, { text: 'Run the gate' });
  await until(() => mapper !== null, 'the command to start');
  const helper = rt.s.sessions.se_helper;
  assert.equal(runningNear(rt, helper), '', 'under a minute, it isn’t long yet');
  assert.equal(runningNear(rt, helper, Date.now() + 2 * 60_000), '- @lead: `npm run check` for 2 min', 'printing, it still runs');
  const leadTurn = rt.turns.get(lead.id);
  finish();
  await until(() => !leadTurn.commands.size, 'the command to end');
  assert.ok(rt.turns.has(lead.id), 'its turn goes on');
  assert.equal(runningNear(rt, helper, Date.now() + 2 * 60_000), '', 'ended, it’s gone while its turn goes on');
  finish();
  await until(() => !rt.turns.size, 'the turn to end');
});

test('#2648 a turn stopped mid-command lists it no more, before its process has exited', async () => {
  const store = new Store(null);
  let started = false;
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({
      name: 'mock',
      async folderFor() {
        return null;
      },
      // A process slow to exit: the step’s end never comes, and the turn settles only when Postbox stops waiting.
      async deliver(/** @type {any} */ _session, /** @type {any} */ _message, /** @type {any} */ ctx) {
        createCodexMapper(ctx).push({ method: 'item/started', params: { item: { id: 'cmd_1', type: 'commandExecution', command: 'npm run check' } } });
        started = true;
        await new Promise((resolve) => ctx.signal.addEventListener('abort', () => setTimeout(resolve, 50)));
      },
    }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const p = rt.createPersona({ handle: 'lead' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  const lead = Object.values(store.pending.sessions()).find((/** @type {any} */ se) => se.personaId === p.id);
  store.emit('persona', { id: 'pe_helper', handle: 'calm-swan', backend: 'mock', child: { parent: p.id, by: lead.id } });
  store.emit('session', { id: 'se_helper', personaId: 'pe_helper', handle: 'calm-swan', threadId: t.id });
  rt.sendMessage(t.id, { text: 'Run the gate' });
  await until(() => started, 'the command to start');
  const helper = rt.s.sessions.se_helper;
  const later = () => Date.now() + 2 * 60_000;
  assert.equal(runningNear(rt, helper, later()), '- @lead: `npm run check` for 2 min');
  rt.stop(lead.id, { silent: true, by: 'you', jobs: 'stop' });
  assert.equal(runningNear(rt, helper, later()), '');
  await until(() => !rt.turns.size, 'the turn to end');
});

/**
 * A lead and two helpers it started, @calm-swan and @ruby-raven, whose adapter offers a way into the running turn, as
 * Codex and Claude Code on this computer do. Only @ruby-raven’s turn runs, or the lead’s, until finish().
 */
async function twoHelpers(runs = 'helper') {
  const store = new Store(null);
  const h = {
    store,
    runs: '',
    rt: /** @type {any} */ (null),
    said: /** @type {string[]} */ ([]),
    mapper: /** @type {any} */ (null),
    ctx: /** @type {any} */ (null),
    finish: () => {},
  };
  h.rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({
      name: 'mock',
      async folderFor() {
        return null;
      },
      async deliver(/** @type {any} */ session, /** @type {any} */ _message, /** @type {any} */ ctx) {
        if (session.id !== h.runs) return;
        ctx.busy?.((/** @type {string} */ text) => h.said.push(text));
        h.ctx = ctx;
        h.mapper = createCodexMapper(ctx);
        await new Promise((resolve) => {
          h.finish = () => resolve(undefined);
        });
      },
    }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const p = h.rt.createPersona({ handle: 'lead' });
  const t = h.rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  const lead = Object.values(store.pending.sessions()).find((/** @type {any} */ se) => se.personaId === p.id);
  for (const [id, handle] of [
    ['a', 'calm-swan'],
    ['b', 'ruby-raven'],
  ]) {
    store.emit('persona', { id: `pe_${id}`, handle, backend: 'mock', child: { parent: p.id, by: lead.id } });
    store.emit('session', { id: `se_${id}`, personaId: `pe_${id}`, handle, threadId: t.id });
  }
  await until(() => h.rt.s.sessions.se_b, 'the helper to be published');
  h.runs = runs === 'lead' ? lead.id : 'se_b';
  h.rt.turnService.run(h.runs, { kind: 'user', text: 'Run the gate.' });
  await until(() => h.mapper !== null, 'the helper’s turn to start');
  return h;
}

test('#2648 a helper is told mid-turn of the job a sibling started after its turn began', async () => {
  const { store, rt, said, mapper, ctx, finish } = await twoHelpers();
  const command = (/** @type {string} */ id) => ({ id, type: 'commandExecution', command: 'git status' });
  mapper.push({ method: 'item/started', params: { item: command('cmd_1') } });
  assert.deepEqual(said, [], 'nothing runs yet');
  store.emit('session', {
    ...store.pending.session('se_a'),
    jobs: [{ id: 'b1', command: 'npm run check', state: 'running', startedAt: Date.now() - 3 * 60_000 }],
  });
  await until(() => rt.s.sessions.se_a.jobs?.length, 'the job to be published');
  // A call sent to the background answers at once: told then, the word could land after the turn’s last answer.
  ctx.toolUse({ id: 'bg_1', name: 'Bash', input: { command: 'npm run lint', run_in_background: true } });
  assert.deepEqual(said, [], 'not on a call sent to the background');
  mapper.push({ method: 'item/started', params: { item: command('cmd_2') } });
  assert.equal(said.length, 1);
  assert.match(said[0], /- @calm-swan: `npm run check` for 3 min$/);
  finish();
  await until(() => !rt.turns.size, 'the turn to end');
});

test('#2648 a parent is told mid-turn of the job its child started, though the busy word has its own way in', async () => {
  const { store, rt, said, mapper, finish } = await twoHelpers('lead');
  store.emit('session', {
    ...store.pending.session('se_a'),
    jobs: [{ id: 'b1', command: 'npm run check', state: 'running', startedAt: Date.now() - 3 * 60_000 }],
  });
  await until(() => rt.s.sessions.se_a.jobs?.length, 'the job to be published');
  mapper.push({ method: 'item/started', params: { item: { id: 'cmd_1', type: 'commandExecution', command: 'git status' } } });
  assert.equal(said.length, 1);
  assert.match(said[0], /- @calm-swan: `npm run check` for 3 min$/);
  finish();
  await until(() => !rt.turns.size, 'the turn to end');
});
