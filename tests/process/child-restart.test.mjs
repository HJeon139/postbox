// A temporary agent cut off mid-turn by a crash goes on at the next start (#2548). The start ends what held it, a
// background job (expireStaleJobs) or a permission card (settleInterrupted), before it reopens what the cut-off turn had
// taken (drainAll): a check of the child as that hold ended found nothing holding it, closed it, and told its parent it
// had finished, so its task was dropped. Through Postbox’s own start, on a copy of the folder as a kill leaves it.

import assert from 'node:assert/strict';
import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '../temp-dirs.mjs';
import { git, until } from './child-room.mjs';

process.env.POSTBOX_BACKENDS = 'mock';
const { start } = await import('../../server/index.mjs');

const PORT = 4472;
const options = (/** @type {string} */ dir) => ({ port: PORT, dataDir: dir, demo: false, quiet: true, claudeHome: dir, hosts: null });
const child = (/** @type {any} */ store) => /** @type {any} */ (Object.values(store.state.personas).find((/** @type {any} */ p) => p.child));
const sessionOf = (/** @type {any} */ store, /** @type {string} */ personaId) =>
  /** @type {any} */ (Object.values(store.state.sessions).find((/** @type {any} */ s) => s.personaId === personaId));

/**
 * A child mid-turn, still in `held` at the kill, and the copy of the folder the kill leaves.
 * @param {(c: any, rt: any, se: any) => unknown} held  what its turn does, such as start a job
 * @param {(se: any) => boolean} holding  that it’s doing it
 */
async function cutOff(held, holding) {
  const dir = tempDir('pb-child-restart-');
  const folder = tempDir('pb-child-restart-repo-');
  git(folder, 'init', '-q', '-b', 'main');
  git(folder, 'commit', '-q', '--allow-empty', '-m', 'first');
  const first = await start({ ...options(dir), fresh: true, listen: false });
  const { rt, store } = first;
  // The first run’s agents, scripted: @planner starts a child, whose turn is still running at the kill.
  rt.adapters.adapters.get('mock').deliver = async (/** @type {any} */ se, /** @type {any} */ _m, /** @type {any} */ c) => {
    if (!c.persona.child) {
      await c.tools.start_agent({ task: 'Build it and report' });
      return c.text('On it.');
    }
    void held(c, rt, se);
    await new Promise((stopped) => c.signal.addEventListener('abort', stopped, { once: true }));
  };
  store.emit('project', { id: 'p1', name: 'P', folder });
  const planner = rt.createPersona({ handle: 'planner', backend: 'mock', tools: ['shell'] });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [planner.id] });
  rt.sendMessage(t.id, { text: '@planner go' });
  await until(() => {
    const se = child(store) && sessionOf(store, child(store).id);
    return se && holding(se) && rt.turns.has(se.id) && !rt.turns.has(sessionOf(store, planner.id).id);
  }, 'the child’s turn holding, its parent’s turn over');
  await store.flush();
  const copy = join(tempDir('pb-child-restart-'), 'data');
  await cp(dir, copy, { recursive: true });
  await rm(join(copy, 'store.lock'), { force: true });
  await first.close();
  return { copy, childId: child(store).id, parentId: sessionOf(store, planner.id).id };
}

/** The next start on what `cutOff` left: the child goes on, and its parent isn’t told it finished. @param {any} cut */
async function goesOn({ copy, childId, parentId }) {
  const again = await start({ ...options(copy), listen: true });
  try {
    const { rt, store } = again;
    const se = sessionOf(store, childId);
    assert.ok(se, 'the child is there at the start');
    const results = () => rt.delivery.inbox(parentId).filter((/** @type {any} */ e) => e.source === 'result');
    // Its cut-off turn goes again, or it closes: whichever comes first.
    const worked = () => store.items(se.threadId).some((/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === se.id && String(i.text ?? '').trim());
    await until(() => rt.turns.has(se.id) || worked() || results().length, 'its turn to go again, or its close');
    assert.deepEqual(
      results().map((/** @type {any} */ e) => e.text),
      [],
      'its parent isn’t told it finished before it worked again',
    );
    assert.ok(child(store), 'it is still here');
  } finally {
    await again.close();
  }
}

test('#2548 a child cut off mid-turn by a crash, with a job running, goes on at the next start, and isn’t closed as finished', {
  timeout: 30_000,
}, async () => {
  const job = (/** @type {any} */ c) => c.job({ id: 'job-1', label: 'Build', command: 'sleep 600', state: 'running' });
  await goesOn(await cutOff(job, (se) => se.jobs?.length));
});

test('#2548 a child cut off by a crash while a permission card of its own waits goes on at the next start, and isn’t closed as finished', {
  timeout: 30_000,
}, async () => {
  // A child’s own calls get no card (permission-cards.mjs, requestPermission), so it’s asked as a folder from an older
  // Postbox may hold one: the start releases its need (settleInterrupted), which checked the child again.
  const asks = (/** @type {any} */ _c, /** @type {any} */ rt, /** @type {any} */ se) =>
    rt.askPerson(se.id, { tool: 'Bash', summary: 'run the build', input: { command: 'npm run build' } });
  await goesOn(await cutOff(asks, (se) => se.needs?.kind === 'permission'));
});
