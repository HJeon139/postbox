// How long a temporary agent’s kept files last (#2594, server/child-kept.mjs): as long as their conversation, on this
// computer. A delete takes its own conversation’s only; a start clears those of conversations gone, unless the store lost
// some of its log; and the worktree-cleanup pass runs that sweep as Postbox starts.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { dropKept, keptRoot, sweepKept } from '../server/child-kept.mjs';
import { openDataFolder } from '../server/data-folder.mjs';
import { dropKeptIn } from '../server/remote/host/child-keep.mjs';
import { startWorktreeCleanup } from '../server/worktree-cleanup.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A work root with kept folders of these names. @param {string[]} names */
function laid(...names) {
  const workRoot = join(tempDir('pb-kept-'), 'workspaces');
  for (const name of names) mkdirSync(join(keptRoot(workRoot), name, 'scratch'), { recursive: true });
  return { workRoot, at: (/** @type {string} */ name) => existsSync(join(keptRoot(workRoot), name)) };
}

/** A store that has these conversations, and whether it lost some of its log. @param {string[]} ids @param {boolean} [incomplete] */
const storeOf = (ids, incomplete = false) =>
  /** @type {any} */ ({ state: { incomplete }, pending: { thread: (/** @type {string} */ id) => (ids.includes(id) ? { id } : undefined) } });

test('a deleted conversation’s kept folders go, and another conversation’s stay, a name that starts the same included', async () => {
  const { workRoot, at } = laid('th_a-brisk-otter', 'th_a-calm-heron', 'th_ab-brisk-otter', 'th_b-quiet-maple');
  await dropKept(workRoot, 'th_a');
  assert.deepEqual([at('th_a-brisk-otter'), at('th_a-calm-heron'), at('th_ab-brisk-otter'), at('th_b-quiet-maple')], [false, false, true, true]);
});

test('a start clears kept folders of conversations that are gone, but nothing when the store lost some of its log', async () => {
  const { workRoot, at } = laid('th_here-brisk-otter', 'th_gone-calm-heron');
  await sweepKept(storeOf(['th_here'], true), workRoot);
  assert.ok(at('th_gone-calm-heron'), 'a conversation it lost isn’t one the person deleted');
  await sweepKept(storeOf(['th_here']), workRoot);
  assert.deepEqual([at('th_here-brisk-otter'), at('th_gone-calm-heron')], [true, false]);
});

test('the worktree-cleanup pass as Postbox starts runs that sweep', async (t) => {
  const data = tempDir('pb-kept-start-');
  const { store } = await openDataFolder(data);
  t.after(() => store.close().catch(() => {}));
  const workRoot = join(data, 'workspaces');
  mkdirSync(join(keptRoot(workRoot), 'th_gone-brisk-otter'), { recursive: true });
  const cleanup = startWorktreeCleanup(store, workRoot, { exec: /** @type {any} */ ((_f, _a, _o, cb) => cb(null, '', '')), delayMs: 1, log: () => {} });
  t.after(() => cleanup.stop());
  await cleanup.done();
  assert.equal(existsSync(join(keptRoot(workRoot), 'th_gone-brisk-otter')), false);
});

test('a kept root that’s a link is left alone, and only a conversation’s own id removes anything', async () => {
  const { workRoot } = laid();
  const elsewhere = tempDir('pb-kept-elsewhere-');
  mkdirSync(join(elsewhere, 'th_gone-brisk-otter'));
  mkdirSync(join(keptRoot(workRoot), '..'), { recursive: true });
  symlinkSync(elsewhere, keptRoot(workRoot));
  await sweepKept(storeOf([]), workRoot);
  await dropKept(workRoot, 'th_gone');
  assert.ok(existsSync(join(elsewhere, 'th_gone-brisk-otter')), 'nothing went through the link');
  const real = laid('th_a-brisk-otter');
  await assert.rejects(dropKeptIn(keptRoot(real.workRoot), 'th'), /isn’t a conversation’s id/);
  await assert.rejects(dropKeptIn(keptRoot(real.workRoot), 'th_a-brisk'), /isn’t a conversation’s id/);
  assert.ok(real.at('th_a-brisk-otter'));
});
