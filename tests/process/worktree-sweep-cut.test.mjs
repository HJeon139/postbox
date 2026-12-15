// #2230 against real git: what a pass over deleted agents’ worktrees does when something changes or stops it partway: an
// agent made meanwhile, git killed at its timeout, Postbox closing, a folder that can’t be deleted, a full disk
// (server/adapters/worktree-sweep.mjs).

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { git, project } from './agent-worktree-fixture.mjs';
import { GONE, installed, room } from './worktree-sweep-fixture.mjs';

/** Runs git, and `act` just before it runs the one whose arguments start with `first`. */
const before = (/** @type {string} */ first, /** @type {(...a: any[]) => unknown} */ act) =>
  /** @type {any} */ (
    async (file, args, o, cb) => {
      if (args.join(' ').startsWith(first) && (await act(args, o, cb)) === 'answered') return;
      execFile(file, args, o, cb);
    }
  );

test('#2230 an agent made while a pass runs keeps its worktree, up to the moment git would remove it', async (t) => {
  const r = await room(t, await project('race'));
  // Each git command reads the filters first: the one before the removal finds the agent made meanwhile.
  let asked = false;
  const back = () => asked && r.store.emit('persona', GONE);
  const exec = /** @type {any} */ (
    (file, args, o, cb) => {
      if (args[0] === 'status') asked = true;
      if (args[0] === 'config') back();
      execFile(file, args, o, cb);
    }
  );
  const said = await r.pass({ exec });
  assert.ok(existsSync(join(r.dir, 'README.md')), said);
  assert.ok(!said.includes(r.dir), 'and nothing is said of it');
});

test('#2230 a removal cut off partway is finished at the next start, packages and all', async (t) => {
  for (const lost of [['README.md'], ['README.md', '.gitignore'], ['.git', 'README.md', '.gitignore', 'web/.gitignore']]) {
    const r = await room(t, await project(`cut-${lost.length}`));
    await installed(r);
    await mkdir(join(r.dir, 'web/node_modules'), { recursive: true });
    await r.commit('web/.gitignore', 'node_modules\n');
    // Git is killed at its timeout: part of the folder is gone, and it printed nothing.
    const cut = before('worktree remove', async (_args, _o, cb) => {
      for (const name of lost) await rm(join(r.dir, name));
      cb(Object.assign(new Error('timed out'), { code: null, killed: true, signal: 'SIGTERM' }), '', '');
      return 'answered';
    });
    assert.match(await r.pass({ exec: cut }), /goes on at its next start/);
    assert.ok(existsSync(join(r.dir, 'node_modules')));
    const said = await r.pass();
    assert.ok(!existsSync(r.dir) && !existsSync(`${r.dir}.removing`), `${lost}: ${said}`);
    assert.ok(!git(r.p.folder, ['worktree', 'list']).includes(GONE.id), 'and git has forgotten it');
    assert.equal(git(r.p.folder, ['show', `${r.branch}:README.md`]), 'hello\n');
  }
});

test('#2230 a file put in what a cut-off removal left keeps the rest', async (t) => {
  const r = await room(t, await project('cut-dirty'));
  const cut = before('worktree remove', async (_args, _o, cb) => {
    await rm(join(r.dir, 'README.md'));
    cb(Object.assign(new Error('timed out'), { killed: true }), '', '');
    return 'answered';
  });
  await r.pass({ exec: cut });
  await writeFile(join(r.dir, 'notes.txt'), 'mine\n');
  assert.match(await r.pass(), /aren’t committed/);
  assert.ok(existsSync(join(r.dir, 'notes.txt')));
});

test('#2230 one git can’t delete whole says what’s in the way, and a mark with nothing left behind it goes quietly', async (t) => {
  const r = await room(t, await project('read-only'));
  await mkdir(join(r.dir, 'sub'));
  await r.commit('sub/a.txt', 'a\n');
  await chmod(join(r.dir, 'sub'), 0o555);
  t.after(() => chmod(join(r.dir, 'sub'), 0o755).catch(() => {}));
  const said = await r.pass();
  assert.match(said, /couldn’t delete all of it \(error: .*Permission denied\)\. See who may change its files\. Delete the folder yourself/);
  assert.doesNotMatch(said, /next start/);
  assert.match(await r.pass(), /couldn’t delete all of its files\. Delete the folder yourself/);
  await chmod(join(r.dir, 'sub'), 0o755);
  await rm(r.dir, { recursive: true });
  assert.doesNotMatch(await r.pass(), /kept/);
  assert.ok(!existsSync(`${r.dir}.removing`));
  assert.equal(await r.pass(), '');
});

test('#2230 closing Postbox stops git while it removes one, and waits for no more', async (t) => {
  const r = await room(t, await project('closing'));
  /** @type {any} */ let cleanup;
  let stopped = false;
  const exec = before('worktree remove', (_args, o, cb) => {
    // A removal that would never end: only the signal stops it.
    execFile(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], o, (...a) => {
      stopped = true;
      cb(...a);
    });
    cleanup.stop();
    return 'answered';
  });
  await r.pass({ exec, started: (c) => (cleanup = c) });
  assert.ok(stopped && existsSync(r.dir));
  await r.pass();
  assert.ok(!existsSync(r.dir), 'the next start removes it');
});

test('#2230 a delete that isn’t on disk removes nothing: a restart would bring the agent back', async (t) => {
  const r = await room(t, await project('unsaved'));
  t.mock.method(console, 'error', () => {});
  const flush = t.mock.method(r.store, 'flush', () => Promise.reject(new Error('the disk is full')));
  assert.match(await r.pass(), /the disk is full/);
  assert.ok(existsSync(join(r.dir, 'README.md')), 'the write that would save it fails');
  flush.mock.restore();
  await r.store.flush();
  r.store.fail(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));
  await r.pass();
  assert.ok(existsSync(join(r.dir, 'README.md')), 'the store has closed');
});
