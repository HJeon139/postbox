// #2066: default local workspaces are keyed by persona id (`agent.<id>`), while live pre-upgrade personas whose
// `workspaces/<handle>` folder already exists on disk keep using it at the same path so Claude Code keeps its
// path-keyed conversations (decided 9 December 2026).

import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { agentFolder } from '../server/adapters/folder.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { tempDir } from './temp-dirs.mjs';

/** Opens a Runtime backed by `data` with a Claude Code adapter pointing at `data/workspaces`. */
async function openAt(data, { hosted = false } = {}) {
  const workRoot = join(data, 'workspaces');
  const store = await new Store(data).load();
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot });
  const adapters = new AdapterRegistry().register(adapter);
  const rt = new Runtime({ store, adapters, config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, hosted } });
  return { store, adapter, rt, workRoot };
}

/** Seeds a pre-upgrade store with personas that have no `workspace` field yet. */
async function seedLegacy(data, personas) {
  const store = await new Store(data).load();
  for (const p of personas) store.emit('persona', { backend: 'claude-code', folder: '', retired: false, version: 1, ...p });
  await store.flush();
  await store.close();
}

test('#2066: live pre-upgrade agent with an existing handle folder keeps working there', async () => {
  const data = tempDir('pb-2066-keep-');
  const legacyDir = join(data, 'workspaces', 'coder');
  mkdirSync(legacyDir, { recursive: true });
  await seedLegacy(data, [{ id: 'pe_old', handle: 'coder' }]);

  const app = await openAt(data);
  try {
    const p = app.rt.personas.get('pe_old');
    assert.equal(p.workspace, 'coder');
    assert.equal(await app.adapter.folderFor(p, null), legacyDir);
    // Project folder still takes precedence over a carried-over workspace.
    const proj = join(data, 'proj');
    assert.equal(await app.adapter.folderFor(p, { folder: proj }), proj);
  } finally {
    app.rt.stopMirrors();
    await app.store.close();
  }
});

test('#2066: after a carried-over persona is deleted, a new persona with the same handle gets agent.<id> even across restarts', async () => {
  const data = tempDir('pb-2066-replace-');
  mkdirSync(join(data, 'workspaces', 'coder'), { recursive: true });
  await seedLegacy(data, [{ id: 'pe_old', handle: 'coder' }]);

  let newId = '';
  const first = await openAt(data);
  try {
    await first.rt.deletePersona('pe_old');
    const created = first.rt.createPersona({ handle: 'coder', backend: 'claude-code' });
    newId = created.id;
    assert.equal(created.workspace, `agent.${newId}`);
    assert.equal(await first.adapter.folderFor(created, null), join(first.workRoot, `agent.${newId}`));
    await first.store.flush();
  } finally {
    first.rt.stopMirrors();
    await first.store.close();
  }

  const second = await openAt(data);
  try {
    const p = second.rt.personas.byHandle('coder');
    assert.equal(p?.id, newId);
    assert.equal(p?.workspace, `agent.${newId}`);
    assert.equal(await second.adapter.folderFor(p, null), join(second.workRoot, `agent.${newId}`));
  } finally {
    second.rt.stopMirrors();
    await second.store.close();
  }
});

test('#2066: a fresh agent with no handle folder gets agent.<id>, and a retired persona is not carried over', async () => {
  const data = tempDir('pb-2066-fresh-');
  mkdirSync(join(data, 'workspaces', 'coder'), { recursive: true });
  await seedLegacy(data, [
    { id: 'pe_fresh', handle: 'writer' },
    { id: 'pe_ret', handle: 'coder', retired: true },
  ]);

  const app = await openAt(data);
  try {
    const fresh = app.rt.personas.get('pe_fresh');
    const retired = app.rt.personas.get('pe_ret');
    assert.equal(fresh.workspace, 'agent.pe_fresh');
    assert.equal(await app.adapter.folderFor(fresh, null), join(app.workRoot, 'agent.pe_fresh'));
    assert.equal(retired.workspace, undefined);
  } finally {
    app.rt.stopMirrors();
    await app.store.close();
  }
});

test('#2066: hosted mode skips workspace carry-over, and unsafe workspace values fall back to agent.<id>', async () => {
  const data = tempDir('pb-2066-hosted-');
  mkdirSync(join(data, 'workspaces', 'coder'), { recursive: true });
  await seedLegacy(data, [{ id: 'pe_old', handle: 'coder' }]);

  const app = await openAt(data, { hosted: true });
  try {
    assert.equal(app.rt.personas.get('pe_old').workspace, undefined);
    assert.equal(await agentFolder({ id: 'pe_safe', handle: 'coder', workspace: '../escape' }, null, app.workRoot), join(app.workRoot, 'agent.pe_safe'));
  } finally {
    app.rt.stopMirrors();
    await app.store.close();
  }
});
