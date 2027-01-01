// The stand-in for ssh that makes this computer a host (#2897, tools/host-here.mjs): only its own made-up destination
// stays here, and only Postbox’s shim sees the host’s home folder from inside a harness. both-places.test.mjs runs
// agents on it.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sshArgs } from '../../server/remote/ssh.mjs';
import { checkHostSettings } from '../../shared/remote-settings.mjs';
import { HOST_HERE, makeHostHere } from '../../tools/host-here.mjs';
import { hostSocketBase } from '../socket-base.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { NO_UNIX } from './host.mjs';

const OPTS = { skip: NO_UNIX, timeout: 30_000 };

/** A host whose real ssh and claude are scripts that say how they were run. */
function setup() {
  const root = tempDir('pbo-', hostSocketBase('pbo-', '/o/h'));
  const real = join(root, 'real');
  mkdirSync(real);
  writeFileSync(join(real, 'ssh'), '#!/bin/sh\necho "real ssh: $*"\n', { mode: 0o755 });
  writeFileSync(join(real, 'claude'), '#!/bin/sh\necho "HOME=$HOME args=$*"\n', { mode: 0o755 });
  return { real, host: makeHostHere(join(root, 'o'), { path: `${real}:/usr/bin:/bin`, realHome: "/someone/o'neil" }) };
}

test('#2897 only the made-up destination runs here; any other, and git’s own ssh, gets the real ssh unchanged', OPTS, () => {
  const { host } = setup();
  const ssh = (/** @type {string[]} */ ...args) => execFileSync(join(host.bin, 'ssh'), args, { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', SECRET: 'x' } });
  const checked = checkHostSettings(undefined);
  assert.ok(checked.ok);
  const args = sshArgs({ destination: HOST_HERE, settings: checked.value, version: '1.0.0' }).slice(0, -1);
  assert.equal(ssh(...args, 'echo "$HOME $SECRET"; pwd'), `${host.home} \n${host.home}\n`);
  assert.equal(ssh('--', 'build.example.com', 'echo no'), 'real ssh: -- build.example.com echo no\n');
  assert.equal(ssh('git@example.com', 'git-upload-pack x'), 'real ssh: git@example.com git-upload-pack x\n');
});

test('#2897 a harness runs with the person’s home folder, and Postbox’s shim with the host’s', OPTS, () => {
  const { host } = setup();
  assert.deepEqual(host.harnesses, ['claude']);
  assert.equal(execFileSync(join(host.home, 'bin', 'claude'), ['-p', 'a b'], { encoding: 'utf8' }), "HOME=/someone/o'neil args=-p a b\n");
  const dir = join(host.home, 'x', 'server', 'remote', 'host');
  mkdirSync(dir, { recursive: true });
  for (const name of ['shim.mjs', 'other.mjs']) writeFileSync(join(dir, name), 'process.stdout.write(process.env.HOME)');
  const home = (/** @type {string} */ name) => execFileSync(host.node, [join(dir, name)], { encoding: 'utf8', env: { HOME: '/home/someone' } });
  assert.equal(home('shim.mjs'), host.home);
  assert.equal(home('other.mjs'), '/home/someone');
  assert.equal(statSync(host.home).mode & 0o077, 0, 'nobody else can read the host’s home');
});

test('#2897 made again with its own programs first on the PATH, it still runs the real ones, never itself', OPTS, () => {
  const { real, host } = setup();
  const again = makeHostHere(join(host.bin, '..'), { path: [host.bin, join(host.home, 'bin'), real].join(':'), realHome: '/home/someone' });
  const run = (/** @type {string} */ file, /** @type {string[]} */ ...args) => execFileSync(file, args, { encoding: 'utf8', timeout: 5000 });
  assert.equal(run(join(again.bin, 'ssh'), 'build.example.com'), 'real ssh: build.example.com\n');
  assert.equal(run(join(again.home, 'bin', 'claude'), '-p'), 'HOME=/home/someone args=-p\n');
});

test('#2897 a folder too long for the host’s sockets is refused with what to do', OPTS, () => {
  const { real } = setup();
  assert.throws(() => makeHostHere(join(real, 'a'.repeat(90))), /too long for the host’s sockets\. Name a shorter folder/);
  const r = spawnSync(process.execPath, [new URL('../../tools/host-here.mjs', import.meta.url).pathname], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Usage:/);
});
