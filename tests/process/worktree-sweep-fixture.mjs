// What the real-git specs of the worktree sweep share (#2230, tests/process/worktree-sweep*.test.mjs): a project with a live
// agent’s worktree and a deleted one’s, and a pass run as Postbox runs it (server/worktree-cleanup.mjs).

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { agentWorktree, branchFor } from '../../server/adapters/agent-worktree.mjs';
import { openDataFolder } from '../../server/data-folder.mjs';
import { startWorktreeCleanup } from '../../server/worktree-cleanup.mjs';
import { git } from './agent-worktree-fixture.mjs';

export const GONE = { id: 'pe_gone', handle: 'gone' };
export const LIVE = { id: 'pe_live', handle: 'live' };

/**
 * A store with the project and the live agent, the live agent’s worktree and the deleted one’s, `dir`; `pass` runs one
 * pass to its end, or until `o.exec` stops it, and gives what it said.
 * @param {import('node:test').TestContext} t @param {{ project: any, workRoot: string }} made
 */
export async function room(t, { project: p, workRoot }) {
  const { store } = await openDataFolder(dirname(workRoot));
  t.after(() => store.close().catch(() => {}));
  store.emit('project', p);
  store.emit('persona', LIVE);
  const [dir, live] = [await agentWorktree(GONE, p, workRoot), await agentWorktree(LIVE, p, workRoot)];
  const pass = async (/** @type {any} */ o = {}) => {
    /** @type {string[]} */ const said = [];
    const cleanup = startWorktreeCleanup(store, workRoot, { log: (l) => said.push(l), ...o });
    o.started?.(cleanup);
    await cleanup.done();
    await cleanup.stop();
    return said.join('\n');
  };
  const commit = async (/** @type {string} */ name, /** @type {string} */ text, where = dir) => {
    await writeFile(join(where, name), text);
    git(where, ['add', '-f', name]);
    git(where, ['commit', '-q', '-m', name]);
  };
  return { p, workRoot, store, dir, live, pass, commit, branch: branchFor(GONE, p) };
}

export const linesOf = (/** @type {string} */ text) => text.split('\n').filter(Boolean);

/** Asserts one pass keeps the deleted agent’s worktree whole, and says why. */
export async function keeps(/** @type {any} */ r, /** @type {RegExp} */ why, /** @type {string[]} */ ...files) {
  const said = await r.pass();
  for (const f of ['.git', ...files]) assert.ok(existsSync(join(r.dir, f)), `${f} is still there: ${said}`);
  assert.match(said, why);
  assert.ok(!existsSync(`${r.dir}.removing`));
}

/** Installed packages in the deleted agent’s worktree: at its top, in a workspace, and a link to the project’s. */
export async function installed(/** @type {any} */ r) {
  await r.commit('.gitignore', 'node_modules\n');
  for (const at of ['node_modules/@scope/pkg', 'node_modules/dep', 'apps/web/node_modules/dep']) {
    await mkdir(join(r.dir, at), { recursive: true });
    await writeFile(join(r.dir, at, 'index.js'), '1\n');
  }
  await mkdir(join(r.dir, 'apps/api'));
  await mkdir(join(r.p.folder, 'shared-packages'));
  await writeFile(join(r.p.folder, 'shared-packages', 'kept.js'), '1\n');
  await symlink(join(r.p.folder, 'shared-packages'), join(r.dir, 'apps/api/node_modules'));
}
