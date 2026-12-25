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
        await new Promise((resolve) => {
          finish = resolve;
        });
        mapper.push({ method: 'item/completed', params: { item: { ...item, status: 'completed', exitCode: 0, aggregatedOutput: '' } } });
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
  assert.equal(runningNear(rt, helper, Date.now() + 2 * 60_000), '- @lead: `npm run check` for 2 min');
  finish();
  await until(() => !rt.turns.size, 'the turn to end');
  assert.equal(runningNear(rt, helper, Date.now() + 2 * 60_000), '', 'ended, it’s gone');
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
