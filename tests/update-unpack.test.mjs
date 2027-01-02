// Unpacking a release’s package (server/update/unpack.mjs; designs/architecture/live-update.md, “Unpacking”): plain files
// under package/ and nothing else, or nothing at all.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { isBuild, recordBuild } from '../server/update/builds.mjs';
import { clearBuilds, unpackBuild } from '../server/update/unpack.mjs';
import { build, pack } from './tar-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const release = { version: '5.93.0', format: 5, file: 'postbox-5.93.0-format5.tgz', sha256: 'ab'.repeat(32) };
const place = () => ({ builds: join(tempDir('pb-unpack-'), '.postbox-builds'), root: tempDir('pb-installed-') });
const unpack = (/** @type {Buffer} */ bytes, at = place()) => unpackBuild(bytes, { release, ...at });

test('a package becomes a build of its own, with its files as they were', async () => {
  const at = place();
  const folder = await unpack(pack([...build(), { name: 'package/app/js/a_b-c.1.mjs', body: 'x'.repeat(600) }]), at);
  assert.equal(isBuild(at.builds, folder), true);
  assert.equal(readFileSync(join(folder, 'app/js/a_b-c.1.mjs'), 'utf8'), 'x'.repeat(600));
  assert.equal(statSync(join(folder, 'bin/postbox.mjs')).mode & 0o777, 0o755);
  assert.equal(statSync(join(folder, 'package.json')).mode & 0o777, 0o644);
  assert.equal(statSync(at.builds).mode & 0o777, 0o700);
  const again = await unpack(pack(build()), at);
  assert.notEqual(again, folder, 'each in a folder of its own: another Postbox may run the first');
  assert.ok(existsSync(join(folder, 'app/js/a_b-c.1.mjs')));
});

test('no other account can write to what it unpacked, whatever the umask', async () => {
  const at = place();
  mkdirSync(join(at.root, 'node_modules/optional'), { recursive: true });
  writeFileSync(join(at.root, 'node_modules/optional/package.json'), '{}');
  const was = process.umask(0);
  try {
    const folder = await unpack(pack([...build('5.93.0', { optionalDependencies: { optional: '1' } }), { name: 'package/app/js/a.mjs' }]), at);
    const paths = ['.', ...readdirSync(folder, { recursive: true }).map(String)].filter((p) => p !== 'node_modules/optional'); // a link to the copy’s own
    assert.ok(paths.includes('app/js') && paths.includes('node_modules'), paths.join());
    assert.deepEqual(
      paths.filter((p) => statSync(join(folder, p)).mode & 0o022),
      [],
    );
  } finally {
    process.umask(was);
  }
});

const wrong = {
  'a link': [{ name: 'package/a', type: '2', link: '/etc' }],
  'a hard link': [{ name: 'package/a', type: '1', link: 'package/package.json' }],
  'a folder entry': [{ name: 'package/a/', type: '5' }],
  'an extended header': [{ name: 'package/a', type: 'x', body: '11 path=b\n' }],
  'a long name': [{ name: 'package/a', type: 'L', body: 'package/b' }],
  'an absolute path': [{ name: '/package/a' }],
  'a path that leaves the package': [{ name: 'package/../../a' }],
  'a path through .': [{ name: 'package/./a' }],
  'a prefix that leaves it': [{ name: 'a', prefix: 'package/..' }],
  'a path outside package/': [{ name: 'other/a' }],
  'an empty part in a path': [{ name: 'package//a' }],
  'a backslash': [{ name: 'package/a\\b' }],
  'a space': [{ name: 'package/a b' }],
  'a letter outside ASCII': [{ name: 'package/é' }],
  'the same path twice': [{ name: 'package/package.json' }],
  'a path that differs in case alone': [{ name: 'package/PACKAGE.json' }],
  'a folder that differs in case alone': [{ name: 'package/BIN/other.mjs' }],
  'a file where a folder is': [{ name: 'package/bin' }],
  'a folder where a file is': [{ name: 'package/package.json/a' }],
  'a size that isn’t one': [{ name: 'package/a', size: '-0000000001 ' }],
  'a size past the end': [{ name: 'package/a', size: '00077777777 ' }],
  'a header with a wrong sum': [{ name: 'package/a', spoil: true }],
};
for (const [what, entries] of Object.entries(wrong))
  test(`${what} refuses the whole package, and leaves nothing`, async () => {
    const at = place();
    await assert.rejects(unpack(pack([...build(), ...entries]), at), { code: 'UNPACK' });
    assert.deepEqual(readdirSync(at.builds), []);
  });

test('what follows the end, no end, too many files and a package that unpacks too large are refused', async () => {
  await assert.rejects(unpack(pack(build(), { end: Buffer.concat([Buffer.alloc(1024), Buffer.from('more'.repeat(128))]) })), { code: 'UNPACK' });
  await assert.rejects(unpack(pack(build(), { end: Buffer.alloc(0) })), { code: 'UNPACK' });
  const many = Array.from({ length: 10_000 }, (_, i) => ({ name: `package/n${i}` }));
  await assert.rejects(unpack(pack([...build(), ...many])), { code: 'UNPACK' });
  await assert.rejects(unpack(gzipSync(Buffer.alloc(201 * 1024 * 1024))), { code: 'UNPACK' });
  await assert.rejects(unpack(Buffer.from('not a package')), { code: 'UNPACK' });
});

test('a package of another version, without the command, or for a newer Node is refused', async () => {
  await assert.rejects(unpack(pack(build('5.92.0'))), { code: 'UNPACK' });
  await assert.rejects(unpack(pack(build().slice(0, 1))), { code: 'UNPACK' });
  await assert.rejects(unpack(pack(build('5.93.0', { engines: { node: '>=99' } }))), { code: 'NODE', message: /Node 99/ });
  await unpack(pack(build('5.93.0', { engines: { node: `>=${process.versions.node}` } })));
});

test('optional packages are used from where the installed copy has them, and one it lacks is left out', async () => {
  const at = place();
  mkdirSync(join(at.root, 'node_modules', 'kokoro-js'), { recursive: true });
  writeFileSync(join(at.root, 'node_modules', 'kokoro-js', 'package.json'), '{"name":"kokoro-js","version":"1.0.0"}');
  const folder = await unpack(pack(build('5.93.0', { optionalDependencies: { 'kokoro-js': '1', 'playwright-core': '1', '../escape': '1' } })), at);
  assert.equal(JSON.parse(readFileSync(join(folder, 'node_modules/kokoro-js/package.json'), 'utf8')).version, '1.0.0');
  assert.deepEqual(readdirSync(join(folder, 'node_modules')), ['kokoro-js']);
});

test('a builds folder that isn’t the person’s alone is refused', async () => {
  const at = place();
  symlinkSync(tempDir('pb-elsewhere-'), at.builds);
  await assert.rejects(unpack(pack(build()), at), /is a link/);
});

test('an old build that can’t be deleted doesn’t stop the others', { skip: process.getuid?.() === 0 }, () => {
  const { builds } = place();
  for (const name of ['postbox-5.1.0-a', 'postbox-5.2.0-a']) {
    mkdirSync(join(builds, name, 'bin'), { recursive: true });
    for (const file of ['package.json', 'bin/postbox.mjs']) writeFileSync(join(builds, name, file), '{}');
    utimesSync(join(builds, name), 1, 1);
  }
  const stuck = join(builds, 'postbox-5.1.0-a', 'bin');
  chmodSync(stuck, 0o500);
  clearBuilds(builds);
  chmodSync(stuck, 0o700);
  assert.equal(existsSync(join(builds, 'postbox-5.2.0-a')), false);
});

test('builds unused for a week go, and never one a copy moved to, one in use, or what isn’t a build', () => {
  const { builds } = place();
  const made = (/** @type {string} */ name, days = 8) => {
    const folder = join(builds, name);
    mkdirSync(join(folder, 'bin'), { recursive: true, mode: 0o700 });
    writeFileSync(join(folder, 'package.json'), '{}');
    writeFileSync(join(folder, 'bin', 'postbox.mjs'), '');
    const at = Date.now() / 1000 - days * 86_400;
    utimesSync(folder, at, at);
    return folder;
  };
  made('postbox-5.1.0-a');
  made('postbox-5.2.0-a', 6);
  made('postbox-5.4.0-a.part');
  recordBuild(builds, { root: '/installed', version: '5.0.0', commit: null }, made('postbox-5.3.0-a'));
  const running = made('postbox-5.5.0-a');
  mkdirSync(join(builds, 'notes'));
  utimesSync(join(builds, 'notes'), 1, 1);
  clearBuilds(builds, running);
  assert.deepEqual(
    readdirSync(builds)
      .filter((n) => !n.endsWith('.json'))
      .sort(),
    ['notes', 'postbox-5.2.0-a', 'postbox-5.3.0-a', 'postbox-5.5.0-a'],
  );
});
