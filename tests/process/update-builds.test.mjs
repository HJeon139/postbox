// Which build an installed copy runs (server/update/builds.mjs; designs/architecture/live-update.md, “How it’s
// installed” and “Who can write to ~/.postbox-builds/”).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { installedCopy, isBuild, recordBuild, recordedBuild, refusedFolder } from '../../server/update/builds.mjs';
import { tempDir } from '../temp-dirs.mjs';

function setup() {
  const dir = tempDir('pb-builds-');
  const [root, builds] = [join(dir, 'installed'), join(dir, '.postbox-builds')];
  const build = (/** @type {string} */ folder) => {
    mkdirSync(join(folder, 'bin'), { recursive: true });
    writeFileSync(join(folder, 'bin', 'postbox.mjs'), '');
    writeFileSync(join(folder, 'package.json'), '{}');
    return folder;
  };
  const version = (/** @type {string} */ v) => writeFileSync(join(root, 'package.json'), JSON.stringify({ version: v }));
  mkdirSync(root);
  mkdirSync(builds, { mode: 0o700 });
  version('5.1.0');
  const runs = async () => {
    const recorded = await recordedBuild(builds, installedCopy(root));
    return recorded?.fits ? recorded.build : null;
  };
  return { dir, root, builds, build, version, runs, next: build(join(builds, 'postbox-5.2.0')) };
}

test('an installed copy runs the build it moved to, until another version is installed', async () => {
  const s = setup();
  assert.equal(await s.runs(), null);
  recordBuild(s.builds, installedCopy(s.root), s.next);
  assert.equal(await s.runs(), s.next);
  s.version('5.1.1');
  assert.equal(await s.runs(), null);
  s.version('5.1.0');
  recordBuild(s.builds, installedCopy(s.root), null);
  assert.equal(await s.runs(), null);
});

test('each installed copy has a record of its own', async () => {
  const s = setup();
  recordBuild(s.builds, installedCopy(s.root), s.next);
  renameSync(s.root, join(s.dir, 'moved'));
  mkdirSync(s.root);
  s.version('5.1.0');
  assert.equal(await recordedBuild(s.builds, installedCopy(join(s.dir, 'moved'))), null);
  assert.equal(await s.runs(), s.next);
});

test('a clone runs the build it moved to until its commit or its files change, and nothing its config names is run', async () => {
  const s = setup();
  const ran = join(s.dir, 'ran');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync('git', ['-C', s.root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { env, timeout: 10_000 });
  const commit = (/** @type {string} */ m) => {
    git('add', '-A');
    git('commit', '-qm', m);
  };
  git('init', '-q');
  commit('one');
  recordBuild(s.builds, installedCopy(s.root), s.next);
  const program = join(s.dir, 'program');
  writeFileSync(program, `#!/bin/sh\ntouch '${ran}'\n`);
  chmodSync(program, 0o755);
  git('config', 'core.fsmonitor', program);
  assert.equal(await s.runs(), s.next);
  assert.equal(existsSync(ran), false);
  git('config', '--unset', 'core.fsmonitor');
  writeFileSync(join(s.root, 'note.txt'), 'a file git doesn’t know');
  assert.equal(await s.runs(), s.next);
  writeFileSync(join(s.root, 'package.json'), '{ "version": "5.1.0" }');
  assert.equal(await s.runs(), null, 'a changed file');
  commit('two');
  assert.equal(await s.runs(), null, 'another commit');
});

test('only a folder right in the builds folder, and no link, is a build', () => {
  const s = setup();
  assert.equal(isBuild(s.builds, s.next), true);
  const elsewhere = s.build(join(s.dir, 'elsewhere'));
  symlinkSync(elsewhere, join(s.builds, 'linked'));
  mkdirSync(join(s.builds, 'empty'));
  for (const folder of [
    elsewhere,
    join(s.builds, 'linked'),
    join(s.builds, 'empty'),
    join(s.builds, 'gone'),
    `${s.builds}/../elsewhere`,
    `${s.next}/`,
    join(s.next, 'bin'),
    s.builds,
    'postbox-5.2.0',
    undefined,
    { length: 1 },
  ])
    assert.equal(isBuild(s.builds, folder), false, String(folder));
});

test('a record that names a build elsewhere, or can’t be read, isn’t followed', async () => {
  const s = setup();
  recordBuild(s.builds, installedCopy(s.root), s.build(join(s.dir, 'elsewhere')));
  assert.equal(await s.runs(), null);
  recordBuild(s.builds, installedCopy(s.root), s.next);
  const record = join(
    s.builds,
    execFileSync('ls', [s.builds], { encoding: 'utf8' })
      .split('\n')
      .find((n) => n.endsWith('.json')) ?? '',
  );
  for (const text of ['', 'null', '[]', '{"build":']) {
    writeFileSync(record, text);
    assert.equal(await s.runs(), null);
  }
});

test('a builds folder that is a link, a file or open to others is refused, and none at all is fine', () => {
  const s = setup();
  assert.equal(refusedFolder(s.builds), null);
  for (const mode of [0o770, 0o702]) {
    chmodSync(s.builds, mode);
    assert.match(refusedFolder(s.builds) ?? '', /other accounts can write/);
  }
  chmodSync(s.builds, 0o700);
  symlinkSync(s.builds, join(s.dir, 'linked'));
  assert.match(refusedFolder(join(s.dir, 'linked')) ?? '', /is a link/);
  assert.match(refusedFolder(join(s.root, 'package.json')) ?? '', /isn’t a folder/);
  assert.equal(refusedFolder(join(s.dir, 'none')), null);
});
