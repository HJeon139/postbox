// #1591: a failed uncommitted-work step at the end of a turn is marked postbox: true and reported once per refusal,
// so two Antigravity agents exchanging “Thanks, noted.” while staying uncommitted still end their exchange.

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

test('#1591 two agents whose worktrees stay uncommitted end a “Thanks, noted.” exchange instead of looping', async () => {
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
      if (calls.length > 20) return;
      const dir = await agentWorktree(ctx.persona, ctx.project, workRoot);
      if (calls.filter((c) => c.handle === ctx.persona.handle).length === 1) {
        git(dir, ['checkout', '-q', '-b', `own-${ctx.persona.handle}`]);
        writeFileSync(join(dir, 'wip.txt'), 'uncommitted\n');
        ctx.text(`@${ctx.persona.handle === 'alpha' ? 'beta' : 'alpha'} please check`);
      } else {
        ctx.text('Thanks, noted.');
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
  assert.ok(calls.length < 10, `expected exchange to end early, got ${calls.length} turns`);
  const failedSteps = store
    .items(t.id)
    .flatMap((i) => i.activity?.steps ?? [])
    .filter((s) => s.id === 'postbox-uncommitted-work');
  assert.equal(failedSteps.length, 2, 'each agent’s refusal shows once, not on every reply');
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
