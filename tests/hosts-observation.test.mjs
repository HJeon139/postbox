import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { commitObserver } from '../server/remote/hosts-observation.mjs';

/** A host whose daemon answers each observe with the states answer gives for the commits asked. */
function answering(/** @type {(commits: string[]) => any[]} */ answer) {
  const link = Object.assign(new EventEmitter(), {
    connected: true,
    send(/** @type {any} */ m) {
      const observation = { worktree: '/work/repo', commits: answer(m.commits) };
      queueMicrotask(() => link.emit('message', { type: 'placed', id: m.id, observation }));
      return true;
    },
  });
  return { need() {}, release() {}, ensureWelcome: async () => {}, link: () => link };
}

test('#718 a host that answers for fewer commits than it was asked leaves all of them unknown', async () => {
  const commit = (/** @type {string} */ id, /** @type {string} */ c) => ({ id, host: { id: 'h' }, cwd: '/work/repo', sha: c.repeat(40) });
  const short = commitObserver(/** @type {any} */ (answering((commits) => commits.slice(1).map(() => ({ pushed: true })))));
  assert.deepEqual(await short([commit('c1', 'a'), commit('c2', 'b')]), { c1: { pushed: null }, c2: { pushed: null } });
  const whole = commitObserver(/** @type {any} */ (answering((commits) => commits.map(() => ({ pushed: true })))));
  assert.deepEqual(await whole([commit('c1', 'a'), commit('c2', 'b')]), {
    c1: { pushed: true, worktree: '/work/repo' },
    c2: { pushed: true, worktree: '/work/repo' },
  });
});
