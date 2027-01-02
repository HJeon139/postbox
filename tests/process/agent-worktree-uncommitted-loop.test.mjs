// #1591: a failed uncommitted-work step at the end of a turn is marked postbox: true and reported once per refusal,
// so an Antigravity agent with nothing to add still ends an exchange quietly while its worktree stays uncommitted.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AdapterRegistry } from '../../server/adapters/adapter.mjs';
import { agentWorktree } from '../../server/adapters/agent-worktree.mjs';
import { commitTurnAndReport } from '../../server/adapters/agent-worktree-commit.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { Runtime } from '../../server/runtime.mjs';
import { Store } from '../../server/store.mjs';
import { git, project } from './agent-worktree-fixture.mjs';

test('#1591 a turn with nothing to add ends quietly though Postbox couldn’t commit its worktree', async () => {
  const { project: p, workRoot } = await project('two-uncommitted');
  const store = new Store(null);
  const calls = [];
  const adapter = {
    name: 'mock-agy',
    async folderFor() {
      return null;
    },
    fork() {},
    async deliver(_session, message, ctx) {
      calls.push({ handle: ctx.persona.handle, text: message.text ?? '' });
      const dir = await agentWorktree(ctx.persona, ctx.project, workRoot);
      if (calls.length === 1) ctx.text('@beta please check');
      else if (calls.length === 2) ctx.text('Looks good.');
      else if (calls.length === 3) {
        // alpha has nothing to add, and its worktree, on a branch of its own, can’t be committed for it.
        git(dir, ['checkout', '-q', '-b', 'own-alpha']);
        writeFileSync(join(dir, 'wip.txt'), 'uncommitted\n');
      }
      await commitTurnAndReport(dir, ctx, workRoot, { log: () => {} });
    },
  };
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(adapter),
    workRoot,
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: p.id, name: 'P', folder: p.folder });
  const a = rt.createPersona({ handle: 'alpha', backend: 'mock-agy' });
  const b = rt.createPersona({ handle: 'beta', backend: 'mock-agy' });
  const t = rt.createThread({ projectId: p.id, title: 'T', personaIds: [a.id, b.id] });
  rt.sendMessage(t.id, { text: '@alpha start' });
  for (let i = 0; i < 2000 && rt.turns.size; i++) await new Promise((r) => setTimeout(r, 2));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    calls.map((c) => c.handle),
    ['alpha', 'beta', 'alpha', 'alpha'],
    'the last is the notice of what stayed uncommitted',
  );
  assert.deepEqual(
    store.items(t.id).filter((i) => i.status === 'failed'),
    [],
    'Postbox’s own step isn’t the agent’s work, so the turn owes no reply',
  );
  await store.close();
});

test('a refusal whose words name Postbox’s temporary folder, new each turn, is told once', async () => {
  const { project: p, workRoot } = await project('full-disk');
  const persona = { id: 'pe_a', handle: 'alpha' };
  const dir = await agentWorktree(persona, p, workRoot);
  writeFileSync(join(dir, 'wip.txt'), 'uncommitted\n');
  const indexes = new Set();
  const fullDisk = async (cwd, args, o) => {
    const index = o?.index;
    if (!args.includes('add') || !index) return runGit(cwd, args, o);
    indexes.add(index);
    return { code: 128, stdout: '', stderr: `fatal: Unable to create '${index}.lock': No space left on device` };
  };
  const told = [];
  const ctx = { persona, project: p, state: {}, uncommittedWork: (refused) => told.push(...refused) };
  for (let i = 0; i < 3; i++) await commitTurnAndReport(dir, ctx, workRoot, { git: fullDisk, log: () => {} });
  assert.equal(indexes.size, 3, 'each turn’s copy of the index is in a new folder');
  assert.equal(told.length, 1);
  assert.match(told[0].why, /No space left on device/);
});
