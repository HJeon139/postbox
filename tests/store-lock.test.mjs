// One store per data folder (server/store-lock.mjs; #508’s storage design, “The data-folder lock”). Today only the
// command line claims a folder (server/home.mjs, lockData, for bin/postbox.mjs); the store itself takes an exclusive
// lock file in its data folder, naming its process (pid and start time) and a token of its own, so two stores on one
// log can’t interleave their lines whatever started them. A lock whose process is gone, or whose pid is alive but
// started at another time, is stale and taken over by renaming it aside first, so of two takeovers exactly one wins;
// close() releases a lock only while it still carries this store’s token.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { lockStore, unlockStore } from '../server/store-lock.mjs';
import { tempDir } from './temp-dirs.mjs';

const tmp = () => tempDir('pb-lock-');
const LOCK = 'store.lock';
/** What the lock file says. @param {string} dir */
const holder = async (dir) => JSON.parse(await readFile(join(dir, LOCK), 'utf8'));

test('a store takes a lock file naming its process in the data folder, and a second store on the folder is refused naming it', async () => {
  const dir = await tmp();
  const a = await new Store(dir).load();
  const lock = await holder(dir);
  assert.equal(lock.pid, process.pid, 'the lock names the process holding it');
  assert.ok(typeof lock.token === 'string' && lock.token.length >= 8, `and carries a token of the store’s own: ${lock.token}`);
  const other = new Store(dir);
  await assert.rejects(
    other.load(),
    (e) => {
      assert.ok(e.message.includes(dir), `names the folder: ${e.message}`);
      assert.ok(e.message.includes(String(process.pid)), `names the pid holding it: ${e.message}`);
      return true;
    },
    'a second store on the same folder is refused',
  );
  assert.deepEqual(await holder(dir), lock, 'the first store keeps its lock');
  a.emit('thread', { id: 't1', members: [] });
  await a.flush();
  await a.close();
});

test('a lock left by a process that is gone is stale and replaced; one held by a live process holds', async () => {
  const dir = await tmp();
  await writeFile(join(dir, LOCK), '2147483646'); // no such process: a lock as the first stores wrote it, a bare pid
  const a = await new Store(dir).load();
  assert.equal((await holder(dir)).pid, process.pid, 'the stale lock was replaced');
  await a.close();
  // The parent process (the test runner) is alive: its lock holds.
  await writeFile(join(dir, LOCK), String(process.ppid));
  await assert.rejects(new Store(dir).load(), new RegExp(String(process.ppid)), 'a live process’s lock refuses the store');
  assert.equal(await readFile(join(dir, LOCK), 'utf8'), String(process.ppid), 'and is left in place');
});

test('a lock whose pid is alive but started at another time belongs to a process that is gone, and is taken over', async () => {
  const dir = await tmp();
  // Start times are injected: the unit suite can’t run `ps`, and off Linux that is where they come from.
  const probe = { started: async () => 1_000 };
  const a = await lockStore(fs, dir, probe);
  const mine = await holder(dir);
  await unlockStore(fs, a);
  await writeFile(join(dir, LOCK), JSON.stringify({ ...mine, started: 1_000 - 60_000, token: 'ofanother' }));
  const b = await lockStore(fs, dir, probe);
  assert.equal((await holder(dir)).token, b.token, 'the pid was reused: the lock is stale, and taken over');
  await unlockStore(fs, b);
});

test('two stores that find the same lock stale and take it over at once: exactly one wins', async () => {
  const dir = await tmp();
  await writeFile(join(dir, LOCK), JSON.stringify({ pid: 2147483646, started: 1, token: 'stale' }));
  const probe = { alive: (pid) => pid === process.pid }; // the stale pid is gone, this process is here
  const outcomes = await Promise.allSettled([lockStore(fs, dir, probe), lockStore(fs, dir, probe)]);
  const won = outcomes.filter((o) => o.status === 'fulfilled');
  const lost = outcomes.filter((o) => o.status === 'rejected');
  assert.equal(won.length, 1, `one takeover wins: ${JSON.stringify(outcomes.map((o) => o.status))}`);
  assert.equal(lost.length, 1);
  assert.match(/** @type {any} */ (lost[0]).reason.message, new RegExp(String(process.pid)), 'the other is refused naming the winner');
  assert.equal((await holder(dir)).token, /** @type {any} */ (won[0]).value.token, 'the winner’s lock is the one in the folder');
  assert.deepEqual(
    (await fs.readdir(dir)).filter((n) => n !== LOCK),
    [],
    'the stale lock, moved aside, is gone',
  );
  await unlockStore(fs, /** @type {any} */ (won[0]).value);
});

test('a release leaves a lock another store took over meanwhile: only the lock carrying this store’s token goes', async () => {
  const dir = await tmp();
  const a = await lockStore(fs, dir);
  await writeFile(join(dir, LOCK), JSON.stringify({ pid: process.pid, started: null, token: 'thenext' })); // as a takeover after a crash leaves it
  await unlockStore(fs, a);
  assert.equal((await holder(dir)).token, 'thenext', 'not this store’s lock: left alone');
  const b = await lockStore(fs, dir, { alive: () => false });
  await unlockStore(fs, b);
  assert.equal(existsSync(join(dir, LOCK)), false, 'its own lock goes');
});

test('close() flushes what is queued and releases the lock, so the next store on the folder loads', async () => {
  const dir = await tmp();
  const a = await new Store(dir).load();
  a.emit('thread', { id: 't1', members: [] });
  await a.close();
  assert.equal(existsSync(join(dir, LOCK)), false, 'the lock is gone');
  const b = await new Store(dir).load();
  assert.ok(b.state.threads.t1, 'what was queued at close() is in the log');
  await b.close();
});

test('a lock draft whose write fails after the open is removed, and the error is raised as is (#2027)', async () => {
  const dir = await tmp();
  const io = {
    ...fs,
    async writeFile(path, _data, opts) {
      await fs.writeFile(path, '', opts); // the open made the file; the write then fails, as on a full disk
      throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    },
  };
  await assert.rejects(lockStore(io, dir), { code: 'ENOSPC' });
  assert.deepEqual(await fs.readdir(dir), [], 'no draft is left behind');
});

test('a disk without hard links refuses the store with what to do: --data on another disk (#2027)', async () => {
  for (const code of ['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS']) {
    const dir = await tmp();
    const io = {
      ...fs,
      async link() {
        throw Object.assign(new Error('operation not supported'), { code });
      },
    };
    await assert.rejects(lockStore(io, dir), (e) => {
      assert.match(e.message, /doesn’t support hard links.*Start it with --data <a folder on another disk>/);
      assert.ok(e.message.includes(dir) && e.message.includes(code), `names the folder and the code: ${e.message}`);
      return true;
    });
    assert.deepEqual(await fs.readdir(dir), [], `no draft or lock is left (${code})`);
  }
});

test('a bare-pid lock is read by postbox.lock’s rule: a leading zero or a pid past the safe integers is unreadable, never a dead holder (#2027)', async () => {
  for (const contents of ['0042', '99999999999999999999']) {
    const dir = await tmp();
    await writeFile(join(dir, LOCK), contents);
    const asked = [];
    const alive = (pid) => {
      asked.push(pid); // a fake: nothing is signaled
      return false;
    };
    const probe = { alive, started: async () => 1 };
    await assert.rejects(lockStore(fs, dir, probe), /is unreadable/);
    assert.deepEqual(asked, [], `no liveness check on what proves nothing (${contents})`);
    assert.equal(await readFile(join(dir, LOCK), 'utf8'), contents, 'and the lock is left in place');
  }
});

test('a lock draft that can’t be removed after its link still leaves the store locked: the link is the claim (#2027)', async () => {
  const dir = await tmp();
  const io = {
    ...fs,
    async rm(path, opts) {
      if (String(path).endsWith('.new')) throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' });
      return fs.rm(path, opts);
    },
  };
  const lock = await lockStore(io, dir);
  assert.equal((await holder(dir)).pid, process.pid);
  await unlockStore(fs, lock);
});

test('a stale lock draft that can’t be removed doesn’t stop the next store from starting: the sweep leaves it (#2027)', async () => {
  const dir = await tmp();
  const stuck = join(dir, `${LOCK}.12345.abcd1234.new`);
  await writeFile(stuck, '{}');
  const old = new Date(Date.now() - 60_000);
  await fs.utimes(stuck, old, old);
  const io = {
    ...fs,
    async rm(path, opts) {
      if (path === stuck) throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' });
      return fs.rm(path, opts);
    },
  };
  const lock = await lockStore(io, dir);
  assert.equal((await holder(dir)).pid, process.pid);
  await unlockStore(fs, lock);
});
