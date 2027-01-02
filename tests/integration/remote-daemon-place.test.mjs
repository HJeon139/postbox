// The daemon’s `place` (server/remote/host/daemon-place.mjs, #1614) with real git: a temporary agent’s copy of a folder on
// its host is made, closed and dropped, once however often it’s asked, and no other folder is ever closed.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { encode, hostPaths, message, PROTOCOL_VERSION } from '../../shared/remote-protocol.mjs';
import { readMessages } from '../fake-daemon.mjs';
import { inProcessDaemon } from '../remote-broker-daemon-setup.mjs';
import { TOKEN, VERSION } from '../remote-broker-fixtures.mjs';
import { hostHome } from '../socket-base.mjs';

const git = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** A daemon in a temp home with a repository in it, and an ask that gives its answer. @param {import('node:test').TestContext} t */
async function daemon(t) {
  const home = hostHome('pbpl-');
  const p = hostPaths(home, VERSION);
  mkdirSync(p.root, { recursive: true, mode: 0o700 });
  writeFileSync(p.token, TOKEN, { mode: 0o600 });
  const { daemon: d } = inProcessDaemon(home, { log: () => {} });
  t.after(async () => {
    d.close();
    await rm(home, { recursive: true, force: true });
  });
  await d.start();
  const input = new PassThrough();
  const output = new PassThrough();
  d.connect({ input, output });
  const msgs = readMessages(output);
  input.write(encode(message('postbox-to-daemon', 'hello', { version: PROTOCOL_VERSION, token: TOKEN })));
  await msgs.next('welcome');
  const folder = join(home, 'project');
  mkdirSync(folder);
  git(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'one\n');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'first');
  const ask = async (/** @type {any} */ body) => {
    input.write(encode(message('postbox-to-daemon', 'place', body)));
    return msgs.next('placed');
  };
  return { home, folder, ask };
}

test('#1614 a copy asked for twice with one id is made once, and closed once, with the same answer each time', async (t) => {
  const { home, folder, ask } = await daemon(t);
  const open = { id: 'o1', do: 'open', folder, name: 'th_1-brisk-otter', branch: 'postbox/brisk-otter' };
  const made = await ask(open);
  assert.equal(made.place.dir, join(home, 'postbox-work', 'children', 'th_1-brisk-otter'));
  assert.deepEqual(await ask(open), made);
  writeFileSync(join(made.place.dir, 'a.txt'), 'two\n');
  const close = { id: 'c1', do: 'close', place: made.place, message: 'What @brisk-otter left' };
  const closed = await ask(close);
  assert.deepEqual(closed.left, { branch: 'postbox/brisk-otter', files: ['a.txt'], more: 0 });
  assert.equal(existsSync(made.place.dir), false);
  assert.deepEqual(await ask(close), closed, 'an answer lost with the connection is given again');
  const other = await ask({ ...open, id: 'o2', name: 'th_1-calm-heron', branch: 'postbox/calm-heron' });
  assert.deepEqual(await ask({ id: 'd1', do: 'drop', place: other.place }), { type: 'placed', id: 'd1' });
  assert.equal(git(folder, 'branch', '--list', 'postbox/calm-heron'), '');
});

test('#1614 a copy closed by a daemon that restarted before it could say so still has its branch named', async (t) => {
  const { folder, ask } = await daemon(t);
  const { place } = await ask({ id: 'o1', do: 'open', folder, name: 'n', branch: 'postbox/n-n' });
  writeFileSync(join(place.dir, 'a.txt'), 'two\n');
  const { left } = await ask({ id: 'c1', do: 'close', place, message: 'x' });
  // Another id, as to a daemon that remembers no answer.
  assert.deepEqual((await ask({ id: 'c2', do: 'close', place, message: 'x' })).left, left);
  const other = (await ask({ id: 'o2', do: 'open', folder, name: 'm', branch: 'postbox/m-m' })).place;
  await rm(other.dir, { recursive: true });
  assert.match((await ask({ id: 'c3', do: 'close', place: other, message: 'x' })).left.why, /already gone/, 'one whose folder somebody deleted says that');
});

test('#1614 a folder with no repository has no copy, and a git that refuses says why', async (t) => {
  const { home, folder, ask } = await daemon(t);
  const open = { do: 'open', name: 'n', branch: 'postbox/n-n' };
  assert.equal((await ask({ ...open, id: 'o1', folder: home })).place, null);
  git(folder, 'branch', 'postbox/n-n');
  assert.match((await ask({ ...open, id: 'o2', folder })).why, /already exists/);
});

test('#1614 only a folder the daemon makes for one is closed or dropped', async (t) => {
  const { home, folder, ask } = await daemon(t);
  const { place } = await ask({ id: 'o1', do: 'open', folder, name: 'n', branch: 'postbox/n-n' });
  for (const [i, dir] of [folder, join(home, 'postbox-work', 'children'), `${place.dir}/in`].entries())
    for (const what of [{ do: 'drop' }, { do: 'close', message: 'x' }])
      assert.match((await ask({ id: `x${i}${what.do}`, ...what, place: { ...place, dir } })).why, /isn’t a folder Postbox made/, dir);
  const up = { id: 'up', do: 'drop', place: { ...place, dir: `${place.dir}/../../../project` } };
  assert.throws(() => message('postbox-to-daemon', 'place', up), /can’t contain “\.\.”/);
  assert.ok(existsSync(join(folder, 'a.txt')));
  assert.ok(existsSync(place.dir));
});

test('#2592 a copy of a folder below its repository’s top is named without a trailing slash, as a host’s path must be', async (t) => {
  const { folder, ask } = await daemon(t);
  mkdirSync(join(folder, 'web'));
  writeFileSync(join(folder, 'web', 'b.txt'), 'b\n');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'web');
  const made = await ask({ id: 'o1', do: 'open', folder: join(folder, 'web'), name: 'n', branch: 'postbox/n-n' });
  assert.equal(made.why, undefined);
  assert.equal(made.place.folder, join(made.place.dir, 'web'));
});

test('#2594 the daemon says which of a task’s paths git ignores and are there, of a copy it made, and of no other folder', async (t) => {
  const { folder, ask } = await daemon(t);
  writeFileSync(join(folder, '.gitignore'), 'scratch/\n');
  mkdirSync(join(folder, 'scratch'));
  writeFileSync(join(folder, 'scratch', 'draft.md'), 'draft\n');
  const { place } = await ask({ id: 'o1', do: 'open', folder, name: 'n', branch: 'postbox/n-n' });
  const paths = [join(folder, 'scratch', 'draft.md'), join(folder, 'a.txt'), join(folder, 'scratch', 'none.md')];
  const said = await ask({ id: 'i1', do: 'ignored', place, paths });
  assert.deepEqual(said.ignored, [paths[0]], 'an ignored draft there is kept; one not there yet is the copy’s');
  assert.match((await ask({ id: 'i2', do: 'ignored', place: { ...place, dir: folder }, paths })).why, /isn’t a folder Postbox made/);
});

test('#2594 the daemon asks git of no copy it didn’t make, and of no repository but the one it made the copy from', async (t) => {
  const { home, folder, ask } = await daemon(t);
  writeFileSync(join(folder, '.gitignore'), 'scratch/\n');
  const { place } = await ask({ id: 'o1', do: 'open', folder, name: 'n', branch: 'postbox/n-n' });
  const other = join(home, 'other');
  mkdirSync(other);
  git(other, 'init', '-q', '-b', 'main');
  writeFileSync(join(other, '.gitignore'), '*\n');
  const none = join(dirname(place.dir), 'none');
  const nowhere = await ask({ id: 'i1', do: 'ignored', place: { ...place, dir: none, folder: none }, paths: [join(folder, 'scratch', 'a.md')] });
  assert.match(nowhere.why ?? '', /isn’t a copy this host made/);
  assert.equal(nowhere.ignored, undefined);
  const elsewhere = await ask({ id: 'i2', do: 'ignored', place: { ...place, repo: other, repos: [other] }, paths: [join(other, 'x.md')] });
  assert.match(elsewhere.why ?? '', /wasn’t made from/);
  assert.equal(elsewhere.ignored, undefined);
  await ask({ id: 'c1', do: 'close', place, message: 'What @n left' });
  assert.match((await ask({ id: 'i3', do: 'ignored', place, paths: [join(folder, 'scratch', 'a.md')] })).why ?? '', /isn’t a copy this host made/);
});

test('#2594 the daemon asks git of no copy it made whose folder has gone since', async (t) => {
  const { folder, ask } = await daemon(t);
  const { place } = await ask({ id: 'o1', do: 'open', folder, name: 'n', branch: 'postbox/n-n' });
  await rm(place.dir, { recursive: true, force: true });
  const gone = await ask({ id: 'i1', do: 'ignored', place, paths: [join(folder, 'scratch', 'a.md')] });
  assert.match(gone.why ?? '', /isn’t a copy this host made/);
  assert.equal(gone.ignored, undefined);
});
