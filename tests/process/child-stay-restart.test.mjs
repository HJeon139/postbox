// A temporary agent that stays after its result keeps its day with no turn across a restart (#2594, server/child-stay.mjs):
// when it went idle is on its record, and Postbox’s own start sets the end again from it. Through the listening start, on
// a copy of the folder as a kill leaves it.

import assert from 'node:assert/strict';
import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { disarmIdle, IDLE_MS, idleArmed } from '../../server/child-stay.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { git, until } from './child-room.mjs';

process.env.POSTBOX_BACKENDS = 'mock';
const { start } = await import('../../server/index.mjs');

const PORT = 4484;
const options = (/** @type {string} */ dir) => ({ port: PORT, dataDir: dir, demo: false, quiet: true, claudeHome: dir, hosts: null });
const child = (/** @type {any} */ store) => /** @type {any} */ (Object.values(store.state.personas).find((/** @type {any} */ p) => p.child));
const sessionOf = (/** @type {any} */ store, /** @type {string} */ personaId) =>
  /** @type {any} */ (Object.values(store.state.sessions).find((/** @type {any} */ s) => s.personaId === personaId));

/** A staying child that gave its result and went idle `ago` ms before the kill, and the copy of the folder it leaves. @param {number} ago */
async function idleAtKill(ago) {
  const dir = tempDir('pb-child-stay-restart-');
  const folder = tempDir('pb-child-stay-restart-repo-');
  git(folder, 'init', '-q', '-b', 'main');
  git(folder, 'commit', '-q', '--allow-empty', '-m', 'first');
  const first = await start({ ...options(dir), fresh: true, listen: false });
  const { rt, store } = first;
  rt.adapters.adapters.get('mock').deliver = async (/** @type {any} */ _se, /** @type {any} */ _m, /** @type {any} */ c) => {
    if (c.persona.child) return c.text('The design holds.');
    if (!child(store)) await c.tools.start_agent({ task: 'Review the design, then stay', stay: true });
    return c.text('On it.');
  };
  store.emit('project', { id: 'p1', name: 'P', folder });
  const planner = rt.createPersona({ handle: 'planner', backend: 'mock', tools: ['shell'] });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [planner.id] });
  rt.sendMessage(t.id, { text: '@planner go' });
  await until(() => child(store)?.child.resulted && ![...rt.turns.keys()].length, 'its result, and every turn over');
  rt.personas.markChild(child(store).id, { idleSince: Date.now() - ago });
  await store.flush();
  const copy = join(tempDir('pb-child-stay-restart-'), 'data');
  await cp(dir, copy, { recursive: true });
  await rm(join(copy, 'store.lock'), { force: true });
  const { id: personaId } = child(store);
  await first.close();
  disarmIdle(sessionOf(store, personaId).id); // the first run’s end is in this process too: only the start sets it again
  return { copy, personaId };
}

test('one idle for less than a day at the kill has its end set again at the start, and stays', async () => {
  const { copy, personaId } = await idleAtKill(1000);
  const again = await start({ ...options(copy), listen: true });
  try {
    const se = sessionOf(again.store, personaId);
    await until(() => idleArmed(se.id), 'its idle end to be set');
    assert.ok(child(again.store), 'it is still here');
  } finally {
    await again.close();
  }
});

test('one idle for more than a day at the kill leaves at the start, as idle', async () => {
  const { copy, personaId } = await idleAtKill(IDLE_MS + 1000);
  const again = await start({ ...options(copy), listen: true });
  try {
    await until(() => !again.store.state.personas[personaId], 'it to leave');
    const line = Object.keys(again.store.state.threads)
      .flatMap((id) => again.store.items(id))
      .find((/** @type {any} */ i) => i.variant === 'child');
    assert.equal(line.state, 'idle');
  } finally {
    await again.close();
  }
});
