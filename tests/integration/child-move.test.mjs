// A temporary agent’s folder moved to another computer and its branch back (#2592; server/child-move.mjs), with real git
// and real daemons in this process over stand-in links: from this computer to a host, from a host to this computer, and
// between two hosts through this computer. Each time the parent’s repository gets the branch, the result’s command
// applies it, and no snapshot, transfer or cache branch is left behind.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { closeElsewhere, dropElsewhere, openElsewhere } from '../../server/child-move.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { askPlace } from '../../server/remote/hosts-places.mjs';
import { standInHost, standInHosts, transfersLeft } from '../remote-stand-in-host.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { project, run } from './child-move-setup.mjs';

/**
 * Starts a child of `folder` on `to`, changes a file there, closes it, and checks its parent’s repository got the branch
 * and the result’s command applies it. @param {any} e @param {string | null} from @param {string | null} to @param {string} repo
 */
async function roundTrip(e, from, to, repo) {
  const name = 'th_1-brisk-otter';
  const branch = 'postbox/brisk-otter';
  const { place, back } = await openElsewhere(e, { from, to, folder: join(repo, 'web'), name, branch });
  assert.equal(readFileSync(join(place.folder, 'a.txt'), 'utf8'), 'not committed\n', 'its parent’s uncommitted work is there');
  assert.match(run(place.folder, 'log', '--format=%s'), /first\n$/, 'with its history');
  writeFileSync(join(place.folder, 'a.txt'), 'the child’s change\n');
  const left = await closeElsewhere(e, { at: to, place, back, message: 'What @brisk-otter left' });
  assert.deepEqual(left, { branch, files: ['web/a.txt'], more: 0 });
  const base = place.base;
  const patch = execFileSync('git', ['diff-tree', '-p', '--binary', base, branch], { cwd: repo });
  execFileSync('git', ['apply'], { cwd: repo, input: patch });
  assert.equal(readFileSync(join(repo, 'web', 'a.txt'), 'utf8'), 'the child’s change\n');
  assert.equal(run(repo, 'for-each-ref', 'refs/postbox/'), '', 'its snapshot is let go');
  assert.equal(run(place.repo, 'branch', '--list', branch), '', 'its branch is out of the cache');
  return place;
}

test('#2592 a child on a host, of a parent on this computer: its branch comes back here', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(tempDir('pbmv-'));
  const place = await roundTrip(e, null, 'h1', repo);
  assert.ok(place.dir.startsWith(join(realpathSync(h.home), 'postbox-work', 'children')), 'it worked on the host');
  assert.deepEqual(await transfersLeft(h.p.transfers), [], 'and the host keeps no bundle');
  assert.equal(h.l.mostBig, 1, 'one chunk in flight on the link');
  assert.equal(e.hosts.needs.size, 0);
});

test('#2592 a child on this computer, of a parent on a host: its branch goes back to the host', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  const place = await roundTrip(e, 'h1', null, repo);
  assert.ok(place.dir.startsWith(realpathSync(e.root)), 'it worked here');
  assert.deepEqual(await transfersLeft(h.p.transfers), []);
});

test('#2592 a child on one host, of a parent on another: its folder and branch pass through this computer', async (t) => {
  const [a, b] = [await standInHost(t, 'pbmva-'), await standInHost(t, 'pbmvb-')];
  const e = { hosts: standInHosts({ a, b }), root: tempDir('pbmv-') };
  const repo = project(a.home);
  const place = await roundTrip(e, 'a', 'b', repo);
  assert.ok(place.dir.startsWith(realpathSync(b.home)));
  assert.deepEqual(await transfersLeft(a.p.transfers, b.p.transfers), []);
});

test('#2592 a branch that can’t go back stays in the cache, and the result says where', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(tempDir('pbmv-'));
  const branch = 'postbox/brisk-otter';
  const { place, back } = await openElsewhere(e, { from: null, to: 'h1', folder: join(repo, 'web'), name: 'th_1-brisk-otter', branch });
  writeFileSync(join(place.folder, 'a.txt'), 'two\n');
  run(repo, 'branch', '-f', branch, 'main'); // someone moved the branch reserved for it
  const left = await closeElsewhere(e, { at: 'h1', place, back, message: 'x' });
  assert.match(left.why ?? '', /its branch couldn’t come back, so it stays in .*\.cache.*: the branch postbox\/brisk-otter moved on since the child started/);
  assert.equal(run(repo, 'rev-parse', branch).trim(), run(repo, 'rev-parse', 'main').trim(), 'theirs stays as they made it');
  assert.match(run(place.repo, 'branch', '--list', branch), /brisk-otter/, 'its work is still there');
});

test('#2592 a host closes, and takes a branch out of, only a cache it made, and arrives only with a whole bundle', async (t) => {
  const h = await standInHost(t);
  const hosts = standInHosts({ h1: h });
  const repo = project(h.home);
  const dir = join(h.home, 'postbox-work', 'children', 'n');
  const place = { folder: dir, dir, repo, branch: 'postbox/n', base: 'a'.repeat(40), repos: [repo] };
  await assert.rejects(askPlace(hosts, 'h1', { do: 'taken', place }), /isn’t a cache Postbox made/);
  await assert.rejects(askPlace(hosts, 'h1', { do: 'close', place, message: 'x', back: true }), /isn’t a cache Postbox made/);
  const sneaky = { ...place, repo: join(h.home, 'postbox-work', 'children', '.cache', '..', '..', 'app') };
  await assert.rejects(askPlace(hosts, 'h1', { do: 'taken', place: sneaky }), /isn’t a cache Postbox made/);
  const arrive = { do: 'arrive', name: 'n', branch: 'postbox/n', key: 'b'.repeat(40), base: 'a'.repeat(40), prefix: '', settings: [], repos: [repo] };
  await assert.rejects(askPlace(hosts, 'h1', { ...arrive, transfer: '0b1c2d3e-4f50-4617-8899-aabbccddeeff' }), /the bundle Postbox sent isn’t all here/);
  assert.equal(run(repo, 'branch', '--list'), '* main\n', 'nothing changed in the project there');
});

test('#2592 a move that fails, a child dropped before it starts and one whose close fails each let the snapshot go', async (t) => {
  const h = await standInHost(t);
  const repo = project(tempDir('pbmv-'));
  const snapshots = () => run(repo, 'for-each-ref', 'refs/postbox/');
  const broken = join(tempDir('pbmv-'), 'not-a-folder');
  writeFileSync(broken, '');
  const nowhere = { hosts: standInHosts({ h1: h }), root: broken };
  const o = { from: null, to: null, folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' };
  await assert.rejects(openElsewhere(nowhere, o));
  assert.equal(snapshots(), '', 'a move that failed after its snapshot');
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const one = await openElsewhere(e, { ...o, to: 'h1' });
  await dropElsewhere(e, { at: 'h1', place: one.place, back: one.back });
  assert.equal(snapshots(), '', 'one dropped before it started');
  const two = await openElsewhere(e, { ...o, to: 'h1', name: 'th_1-b', branch: 'postbox/b' });
  run(two.place.folder, 'init', '-q', 'nested'); // a repository of its own in its copy, which no branch can hold
  const left = await closeElsewhere(e, { at: 'h1', place: two.place, back: two.back, message: 'x' });
  assert.match(left.why ?? '', /a repository of its own/);
  assert.equal(snapshots(), '', 'one whose close failed, whose work stays there');
});

test('#2592 two children of one snapshot share its ref, named by its commit, which goes when the last of them does', async (t) => {
  const h = await standInHost(t);
  const repo = project(tempDir('pbmv-'));
  /** @type {any[]} */
  const live = [];
  const e = {
    hosts: standInHosts({ h1: h }),
    root: tempDir('pbmv-'),
    inUse: (/** @type {any} */ b) => live.some((x) => x.base === b.base && x.repo === b.repo),
  };
  const o = { from: null, to: 'h1', folder: join(repo, 'web') };
  const one = await openElsewhere(e, { ...o, name: 'th_1-a', branch: 'postbox/a' });
  const two = await openElsewhere(e, { ...o, name: 'th_1-b', branch: 'postbox/b' });
  live.push(one.back, two.back);
  const refs = () => run(repo, 'for-each-ref', '--format=%(refname)', 'refs/postbox/snapshots/').split('\n').filter(Boolean).sort();
  assert.deepEqual(refs(), [...new Set([`refs/postbox/snapshots/${one.back.base}`, `refs/postbox/snapshots/${two.back.base}`])].sort());
  live.splice(0, 1);
  await closeElsewhere(e, { at: 'h1', place: one.place, back: one.back, message: 'x' });
  if (one.back.base === two.back.base) assert.deepEqual(refs(), [`refs/postbox/snapshots/${two.back.base}`], 'kept while the other works');
  live.splice(0, 1);
  await closeElsewhere(e, { at: 'h1', place: two.place, back: two.back, message: 'x' });
  assert.deepEqual(refs(), []);
});

test('#2592 a shallow clone can’t send a child to another computer, and says why', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const full = project(tempDir('pbmv-'));
  run(full, 'commit', '-q', '-am', 'second');
  const shallow = join(tempDir('pbmv-'), 'clone');
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${full}`, shallow]);
  await assert.rejects(openElsewhere(e, { from: null, to: 'h1', folder: shallow, name: 'th_1-a', branch: 'postbox/a' }), /shallow/);
  assert.equal(run(shallow, 'for-each-ref', 'refs/postbox/'), '');
});

test('#2592 a moved child’s branch is reserved as it starts: a name taken in its parent’s repository is refused then, not at its end', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(tempDir('pbmv-'));
  run(repo, 'branch', 'postbox/a', 'main'); // a child of the same name in another conversation
  const o = { from: null, to: 'h1', folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' };
  await assert.rejects(openElsewhere(e, o), /a branch postbox\/a there already/);
  assert.equal(run(repo, 'for-each-ref', 'refs/postbox/'), '', 'and nothing of it is left');
  const b = await openElsewhere(e, { ...o, name: 'th_1-b', branch: 'postbox/b' });
  assert.equal(run(repo, 'rev-parse', 'postbox/b').trim(), b.back.base, 'reserved at its snapshot');
  const left = await closeElsewhere(e, { at: 'h1', place: b.place, back: b.back, message: 'x' });
  assert.equal(left.branch, null);
  assert.equal(run(repo, 'branch', '--list', 'postbox/b'), '', 'one that changed nothing gives the name back');
});

test('#2592 a move is refused as it starts when either end’s git is older than 2.48', async (t) => {
  const h = await standInHost(t);
  const repo = project(tempDir('pbmv-'));
  /** @type {any} */
  const old = (/** @type {string} */ cwd, /** @type {string[]} */ args, /** @type {any} */ o) =>
    args[0] === 'version' ? Promise.resolve({ code: 0, stdout: 'git version 2.34.1\n', stderr: '' }) : runGit(cwd, args, o);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-'), git: old };
  await assert.rejects(openElsewhere(e, { from: null, to: 'h1', folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' }), /older than 2\.48/);
  assert.equal(run(repo, 'for-each-ref', 'refs/'), run(repo, 'for-each-ref', 'refs/heads/main'), 'nothing reserved, nothing kept');
});
