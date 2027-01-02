// An agent’s worktree whose folder can’t be made (#732): real git, and a folder of worktrees that can’t be written. The
// agent works in a folder of its own instead, and why, which its room is told, gives Postbox’s words and the code,
// never Node’s message, which names the folder’s place on this computer.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { test } from 'node:test';
import { agentPlace, worktreesRootFor } from '../../server/adapters/agent-worktree.mjs';
import { project } from './agent-worktree-fixture.mjs';

const asRoot = process.getuid?.() === 0; // root writes in a read-only folder

test('#732: a worktree whose folder can’t be made says why by the code, and the agent works in its own folder', { skip: asRoot }, async () => {
  const { project: p, workRoot } = await project('words');
  const worktrees = worktreesRootFor(workRoot);
  mkdirSync(worktrees, { recursive: true });
  chmodSync(worktrees, 0o500);
  try {
    const at = await agentPlace({ id: 'pe_1', handle: 'gem' }, p, workRoot, { log: () => {} });
    assert.ok(existsSync(at.folder), 'it works in a folder of its own');
    assert.ok(!String(at.why).includes(worktrees), `no path of this computer: ${at.why}`);
    assert.equal(at.why, 'Postbox couldn’t make the folder for its worktrees: EACCES');
  } finally {
    chmodSync(worktrees, 0o700);
  }
});
