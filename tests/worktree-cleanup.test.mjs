// #2230: Postbox clears the worktrees of deleted agents as it starts and after a persona or a project is deleted, in the
// background (server/worktree-cleanup.mjs). What a pass removes is checked against real git, in
// tests/process/worktree-sweep.test.mjs; git is a fake here, so these check when a pass runs, and how git is run.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { WHOLE_TIMEOUT_MS } from '../server/adapters/agent-worktree.mjs';
import { openDataFolder } from '../server/data-folder.mjs';
import { Running } from '../server/running.mjs';
import { startWorktreeCleanup } from '../server/worktree-cleanup.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A store, the worktree of an agent it doesn’t have, laid out as git leaves one, and a git that finds nothing in it. @param {import('node:test').TestContext} t */
async function room(t) {
  const data = tempDir('pb-wtclean-');
  const { store } = await openDataFolder(data);
  t.after(() => store.close().catch(() => {}));
  const dir = join(data, 'worktrees', 'pr_1', 'pe_gone-12345678');
  const record = join(data, 'repo', '.git', 'worktrees', 'x');
  const lay = () => {
    for (const d of [dir, record]) mkdirSync(d, { recursive: true });
    writeFileSync(join(record, 'commondir'), '../..\n');
    writeFileSync(join(dir, '.git'), `gitdir: ${record}\n`);
  };
  lay();
  /** @type {{ args: string[], timeout: number }[]} */ const ran = [];
  const exec = /** @type {any} */ (
    (_file, args, o, cb) => {
      ran.push({ args, timeout: o.timeout });
      if (args[1] === 'remove') rmSync(dir, { recursive: true });
      cb(null, args[0] === 'symbolic-ref' ? 'postbox/pr_1-gone-pe_gone\n' : '', '');
    }
  );
  /** @type {string[]} */ const said = [];
  const start = (o = {}) => {
    const cleanup = startWorktreeCleanup(store, join(data, 'workspaces'), { exec, delayMs: 1, log: (l) => said.push(l), ...o });
    t.after(() => cleanup.stop());
    return cleanup;
  };
  return { store, dir, lay, ran, said, start };
}

test('#2230 a pass runs at start and after a persona or project is deleted, and on no other event', async (t) => {
  const r = await room(t);
  const cleanup = r.start();
  await cleanup.done();
  assert.ok(!existsSync(r.dir), 'at start');
  for (const kind of ['persona', 'project']) {
    r.lay();
    r.store.emit('notify', { text: 'hello' });
    r.store.emit('remove', { kind: 'session', id: 'se_1' });
    await new Promise((go) => setTimeout(go, 20));
    assert.ok(existsSync(r.dir), 'another event starts none');
    r.store.emit('remove', { kind, id: 'x_1' });
    await new Promise((go) => setTimeout(go, 20));
    await cleanup.done();
    assert.ok(!existsSync(r.dir), `after a ${kind} is deleted`);
  }
  await cleanup.stop();
  r.lay();
  r.store.emit('remove', { kind: 'persona', id: 'x_2' });
  await new Promise((go) => setTimeout(go, 20));
  assert.ok(existsSync(r.dir), 'and none once it’s stopped');
});

test('#2230 git gets minutes, not seconds, to read and remove a large worktree', async (t) => {
  const r = await room(t);
  await r.start().done();
  assert.ok(r.ran.some((g) => g.args.join(' ').startsWith('worktree remove')));
  assert.ok(r.ran.every((g) => g.timeout === WHOLE_TIMEOUT_MS));
});

test('#2230 a store that lost some of its log clears nothing: the agent may be in what it lost', async (t) => {
  const r = await room(t);
  r.store.state.incomplete = true;
  await r.start().done();
  assert.ok(existsSync(r.dir));
  assert.deepEqual(r.ran, []);
});

test('#2230 a worktree that stays is said once, not at every pass', async (t) => {
  const r = await room(t);
  writeFileSync(join(r.dir, '..', '..', '..', 'repo', '.git', 'worktrees', 'x', 'locked'), '');
  const cleanup = r.start();
  await cleanup.done();
  r.store.emit('remove', { kind: 'persona', id: 'x_1' });
  await new Promise((go) => setTimeout(go, 20));
  await cleanup.done();
  assert.equal(r.said.length, 1);
  assert.match(r.said[0], /it’s locked/);
});

test('#2230 a pass waits for the deleted agent’s processes to exit, and closing Postbox doesn’t', async (t) => {
  const r = await room(t);
  const running = new Running();
  running.exiting.set('se_gone', /** @type {any} */ ({}));
  running.exiting.set('se_here', /** @type {any} */ ({}));
  const exits = () => running.exitsOfDeleted((id) => id === 'se_here');
  const cleanup = r.start({ exits });
  await new Promise((go) => setTimeout(go, 20));
  assert.deepEqual(r.ran, [], 'it still exits');
  running.exited('se_gone');
  await cleanup.done();
  assert.ok(!existsSync(r.dir), 'the agent that’s here holds up nothing');
  r.lay();
  running.exiting.set('se_gone', /** @type {any} */ ({}));
  await r.start({ exits }).stop();
  assert.ok(existsSync(r.dir));
});

test('#2230 an agent deleted while a pass runs or waits gets a wait of its own', async (t) => {
  const r = await room(t);
  r.store.emit('project', { id: 'pr_1' });
  r.store.emit('persona', { id: 'pe_late' });
  const late = join(r.dir, '..', 'pe_late-12345678');
  mkdirSync(late);
  /** @type {() => void} */ let exited = () => {};
  const cleanup = r.start({ delayMs: 60_000, exits: () => new Promise((done) => (exited = () => done(undefined))) });
  await new Promise((go) => setTimeout(go, 20));
  r.store.emit('remove', { kind: 'persona', id: 'pe_late' });
  exited();
  await cleanup.done();
  assert.ok(!existsSync(r.dir), 'the one gone when it began goes');
  assert.ok(existsSync(late) && !r.said.some((l) => l.includes(late)), 'the other isn’t looked at yet');
});

test('#2230 the last of two agents deleted close together gets the whole wait', async (t) => {
  const r = await room(t);
  rmSync(r.dir, { recursive: true });
  const cleanup = r.start({ delayMs: 100 });
  await cleanup.done();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  r.store.emit('remove', { kind: 'persona', id: 'pe_first' });
  t.mock.timers.tick(60);
  r.lay();
  r.store.emit('remove', { kind: 'persona', id: 'pe_gone' });
  t.mock.timers.tick(60);
  await cleanup.done();
  assert.ok(existsSync(r.dir), 'past the first one’s wait');
  t.mock.timers.tick(40);
  await cleanup.done();
  assert.ok(!existsSync(r.dir));
});
