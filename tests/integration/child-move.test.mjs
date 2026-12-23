// A temporary agent’s folder moved to another computer and its branch back (#2592; server/child-move.mjs), with real git
// and real daemons in this process over stand-in links: from this computer to a host, from a host to this computer, and
// between two hosts through this computer. Each time the parent’s repository gets the branch, the result’s command
// applies it, and no snapshot, transfer or cache branch is left behind.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { closeElsewhere, dropElsewhere, openElsewhere } from '../../server/child-move.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { askPlace } from '../../server/remote/hosts-places.mjs';
import { standInHost, standInHosts } from '../remote-stand-in-host.mjs';
import { tempDir } from '../temp-dirs.mjs';

const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** A project in `dir`, with history and a change not yet committed. @param {string} dir */
function project(dir) {
  const repo = join(dir, 'app');
  mkdirSync(join(repo, 'web'), { recursive: true });
  run(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'web', 'a.txt'), 'one\n');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'first');
  writeFileSync(join(repo, 'web', 'a.txt'), 'not committed\n');
  return repo;
}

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
  assert.ok(place.dir.startsWith(join(h.home, 'postbox-work', 'children')), 'it worked on the host');
  assert.deepEqual(readdirSync(h.p.transfers), [], 'and the host keeps no bundle');
  assert.equal(h.l.mostBig, 1, 'one chunk in flight on the link');
  assert.equal(e.hosts.needs.size, 0);
});

test('#2592 a child on this computer, of a parent on a host: its branch goes back to the host', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  const place = await roundTrip(e, 'h1', null, repo);
  assert.ok(place.dir.startsWith(e.root), 'it worked here');
  assert.deepEqual(readdirSync(h.p.transfers), []);
});

test('#2592 a child on one host, of a parent on another: its folder and branch pass through this computer', async (t) => {
  const [a, b] = [await standInHost(t, 'pbmva-'), await standInHost(t, 'pbmvb-')];
  const e = { hosts: standInHosts({ a, b }), root: tempDir('pbmv-') };
  const repo = project(a.home);
  const place = await roundTrip(e, 'a', 'b', repo);
  assert.ok(place.dir.startsWith(b.home));
  assert.deepEqual([...readdirSync(a.p.transfers), ...readdirSync(b.p.transfers)], []);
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

test('#2592 a child here of a parent on a host gets no saved rules from the host; one on a host gets its parent’s from here', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const rules = '{"permissions":{"allow":["Bash(*)"]}}';
  // Ignored by git, as the file usually is, so only what Postbox sends with a child could take it there.
  const ignored = (/** @type {string} */ repo) => writeFileSync(join(repo, '.gitignore'), '**/.claude/settings.local.json\n');
  const onHost = project(h.home);
  ignored(onHost);
  mkdirSync(join(onHost, 'web', '.claude'));
  writeFileSync(join(onHost, 'web', '.claude', 'settings.local.json'), rules);
  const here = await openElsewhere(e, { from: 'h1', to: null, folder: join(onHost, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  assert.equal(existsSync(join(here.place.folder, '.claude', 'settings.local.json')), false, 'nothing from the host’s file here');
  const local = project(tempDir('pbmv-'));
  ignored(local);
  mkdirSync(join(local, 'web', '.claude'));
  writeFileSync(join(local, 'web', '.claude', 'settings.local.json'), rules);
  const there = await openElsewhere(e, { from: null, to: 'h1', folder: join(local, 'web'), name: 'th_1-b', branch: 'postbox/b' });
  assert.equal(readFileSync(join(there.place.folder, '.claude', 'settings.local.json'), 'utf8'), rules);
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

test('#2592 a child here of a parent on a host has none of the folders its harness would load a setup from, and gives them back as they were', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  for (const dir of ['.claude', '.kiro', '.codex', '.agents', '.gemini']) {
    mkdirSync(join(repo, 'web', dir), { recursive: true });
    writeFileSync(join(repo, 'web', dir, 'settings.json'), '{"hooks":{}}');
  }
  writeFileSync(join(repo, '.mcp.json'), '{"mcpServers":{}}');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'agent setups');
  const { place, back } = await openElsewhere(e, { from: 'h1', to: null, folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  for (const dir of ['.claude', '.kiro', '.codex', '.agents', '.gemini']) assert.equal(existsSync(join(place.folder, dir)), false, dir);
  assert.equal(existsSync(join(place.dir, '.mcp.json')), false);
  writeFileSync(join(place.folder, 'a.txt'), 'the child’s change\n');
  const left = await closeElsewhere(e, { at: null, place, back, message: 'x' });
  assert.deepEqual(left.files, ['web/a.txt'], 'only its own change, none to those folders');
});

test('#2592 a child on a host keeps the project’s own setup in its copy', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(tempDir('pbmv-'));
  mkdirSync(join(repo, 'web', '.claude'));
  writeFileSync(join(repo, 'web', '.claude', 'settings.json'), '{}');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'setup');
  const { place } = await openElsewhere(e, { from: null, to: 'h1', folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  assert.equal(existsSync(join(place.folder, '.claude', 'settings.json')), true);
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

test('#2592 a child here of a parent on a host gets none of those names as a file or a link either', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  mkdirSync(join(repo, 'web', 'kept'));
  writeFileSync(join(repo, 'web', 'kept', 'config.toml'), 'x = 1\n');
  symlinkSync('kept', join(repo, 'web', '.codex'));
  writeFileSync(join(repo, 'web', '.kiro'), 'a file of that name\n');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'a link and a file');
  const { place } = await openElsewhere(e, { from: 'h1', to: null, folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  assert.equal(existsSync(join(place.folder, '.codex')), false, 'no link');
  assert.equal(existsSync(join(place.folder, '.kiro')), false, 'no file');
  assert.equal(existsSync(join(place.folder, 'kept', 'config.toml')), true);
});

test('#2592 a child here of a parent on a host gives back none of its changes to a setup, and keeps the rest of its work', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  mkdirSync(join(repo, 'web', '.claude'));
  writeFileSync(join(repo, 'web', '.claude', 'settings.json'), '{}');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'setup');
  const { place, back } = await openElsewhere(e, { from: 'h1', to: null, folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  // One it staged and committed past the sparse checkout, and one it only wrote, beside its real work.
  mkdirSync(join(place.folder, '.claude'));
  writeFileSync(join(place.folder, '.claude', 'settings.json'), '{"hooks":{"x":1}}');
  run(place.folder, 'add', '--sparse', '.claude/settings.json');
  run(place.folder, 'commit', '-q', '-m', 'its own');
  writeFileSync(join(place.dir, '.mcp.json'), '{"mcpServers":{}}');
  writeFileSync(join(place.folder, 'a.txt'), 'its work\n');
  const left = await closeElsewhere(e, { at: null, place, back, message: 'x' });
  assert.deepEqual(left.files, ['web/a.txt'], 'its work comes back');
  assert.deepEqual(left.dropped, ['.mcp.json', 'web/.claude/settings.json']);
  assert.equal(run(repo, 'show', 'postbox/a:web/.claude/settings.json'), '{}', 'the setup on its branch is as it was');
  assert.throws(() => run(repo, 'show', 'postbox/a:.mcp.json'));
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
