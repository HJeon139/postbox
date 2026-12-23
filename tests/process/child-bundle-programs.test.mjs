// A worktree that holds what came from another computer runs no program its repository’s config names (#2592;
// designs/architecture/child-sessions.md, “On another computer”, the third security rule): the child can write that
// config, and Postbox’s own commands there, the commit at its close and a later fetch into the same cache, must not run it.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchBundle, snapshotRef } from '../../server/remote/host/child-bundle.mjs';
import { closePlace } from '../../server/remote/host/child-place.mjs';
import { computers, git, run, sendChild } from './child-bundle-setup.mjs';

/** A script that leaves a file named for it when it runs: the marker, and the script’s path. @param {string} dir @param {string} name */
function marker(dir, name) {
  const ran = join(dir, `${name}-ran`);
  const script = join(dir, `${name}.sh`);
  writeFileSync(script, `#!/bin/sh\ntouch '${ran}'\nexit 1\n`, { mode: 0o755 });
  return { ran, script };
}

for (const [what, keys] of /** @type {[string, (s: string) => string[][]][]} */ ([
  [
    'a signing program',
    (s) => [
      ['commit.gpgSign', 'true'],
      ['gpg.program', s],
    ],
  ],
  [
    'an SSH signing program',
    (s) => [
      ['commit.gpgSign', 'true'],
      ['gpg.format', 'ssh'],
      ['gpg.ssh.program', s],
      ['user.signingKey', 'key::x'],
    ],
  ],
  [
    'an SSH key command',
    (s) => [
      ['commit.gpgSign', 'true'],
      ['gpg.format', 'ssh'],
      ['gpg.ssh.defaultKeyCommand', s],
    ],
  ],
  [
    'an X.509 signing program',
    (s) => [
      ['commit.gpgSign', 'true'],
      ['gpg.format', 'x509'],
      ['gpg.x509.program', s],
    ],
  ],
  ['a file system monitor', (s) => [['core.fsmonitor', s]]],
])) {
  test(`#2592 a child’s close runs no ${what} its repository’s config names`, async () => {
    const c = computers();
    const { place, cache } = await sendChild(c, 'th_1-a');
    const m = marker(c.root, 'program');
    for (const [k, v] of keys(m.script)) run(cache, 'config', k, v);
    writeFileSync(join(place.folder, 'a.txt'), 'its work\n');
    await closePlace(place, { message: 'x', git });
    assert.equal(existsSync(m.ran), false, `${what} ran`);
  });
}

test('#2592 a fetch into a cache reaches no other computer the cache’s config names, nor runs its ssh command', async () => {
  const c = computers();
  const { snap, out, cache } = await sendChild(c, 'th_1-a');
  const m = marker(c.root, 'ssh');
  run(cache, 'config', `url.ssh://nowhere.invalid/x.insteadOf`, out);
  run(cache, 'config', 'core.sshCommand', m.script);
  await fetchBundle({ repo: cache, bundle: out, ref: snapshotRef(snap.base), to: 'refs/postbox/x', git }).catch(() => {});
  assert.equal(existsSync(m.ran), false, 'its ssh command ran');
});

test('#2592 a fetch into a cache runs no command its config names to list another repository’s refs', async () => {
  const c = computers();
  const { snap, out, cache } = await sendChild(c, 'th_1-a');
  const m = marker(c.root, 'refs');
  mkdirSync(join(cache, 'objects', 'info'), { recursive: true });
  writeFileSync(join(cache, 'objects', 'info', 'alternates'), `${join(c.repo, '.git', 'objects')}\n`);
  run(cache, 'config', 'core.alternateRefsCommand', m.script);
  await fetchBundle({ repo: cache, bundle: out, ref: snapshotRef(snap.base), to: 'refs/postbox/x', git }).catch(() => {});
  assert.equal(existsSync(m.ran), false, 'its command ran');
});
