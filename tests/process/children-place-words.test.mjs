// start_agent when the helper’s folder can’t be made (#732): real git, and a folder of worktrees that can’t be written,
// so making the child’s folder fails. The refusal says so in Postbox’s words and the error’s code, never Node’s message,
// which names the folder’s place on this computer.

import assert from 'node:assert/strict';
import { chmodSync, mkdirSync } from 'node:fs';
import { test } from 'node:test';
import { worktreesRootFor } from '../../server/adapters/agent-worktree.mjs';
import { setup, start, until } from './child-room.mjs';

const asRoot = process.getuid?.() === 0; // root writes in a read-only folder

test('#732: a helper whose folder can’t be made is refused by the code, not the folder’s place', { skip: asRoot }, async () => {
  const r = setup();
  const worktrees = worktreesRootFor(r.rt.config.workRoot);
  mkdirSync(worktrees, { recursive: true });
  chmodSync(worktrees, 0o500);
  try {
    const said = start(r);
    await until(() => said.message, 'the answer');
    assert.equal(said.ok, false, said.message);
    assert.ok(!said.message.includes(worktrees), `no path of this computer: ${said.message}`);
    assert.equal(
      said.message,
      'Postbox couldn’t make a folder for the agent, so it didn’t start: EACCES. Check that Postbox can write to its data folder, or start it with here: true to work in your folder.',
    );
    assert.equal(r.child(), undefined, 'no helper started');
  } finally {
    chmodSync(worktrees, 0o700);
  }
});
