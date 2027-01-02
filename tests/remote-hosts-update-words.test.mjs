// An install that fails on this computer’s side, not an SshFailure, as a waiting caller gets it (#732): a failure to
// keep the host’s token names a path in Postbox’s data folder, and the caller passes it on to a turn’s start, a model
// try or start_agent, which agents read. ssh is never run: tests/remote-hosts-update-fixtures.mjs’s fake answers.

import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { INSTANCE_FILE, tokenFile } from '../server/remote/install-token.mjs';
import { SshFailure } from '../server/remote/ssh-failures.mjs';
import { startFailure } from '../server/remote/start-failure.mjs';
import { installs, rig } from './remote-hosts-update-fixtures.mjs';

test('#732: an install whose token can’t be kept gives the waiting caller Postbox’s words, with no path of this computer', async (t) => {
  /** @type {any} */
  const r = rig({
    install: (/** @type {any} */ child) => {
      r.attach = 'daemon';
      installs(child);
    },
  });
  const file = tokenFile(r.dataDir, 'h1');
  // The new token can’t be renamed into place: Node’s own error, which names the data folder’s path.
  const real = fsp.rename;
  fsp.rename = (from, to) => (to === file ? real(from, join(to, 'gone', 'token')) : real(from, to));
  syncBuiltinESMExports();
  t.after(() => {
    fsp.rename = real;
    syncBuiltinESMExports();
  });
  try {
    await r.mgr.setKeepUpdated('h1', true);
    const e = await r.mgr.ensureWelcome('h1').then(
      () => null,
      (f) => f,
    );
    assert.ok(e instanceof Error, 'it rejects');
    assert.equal(r.runs.length, 1, 'the install ran');
    assert.ok(!(e instanceof SshFailure), 'not a host’s failure: what’s decided from one isn’t, as before');
    assert.match(String(e.code), /^E[A-Z]+$/, 'its code is kept');
    assert.ok(!e.message.includes(r.dataDir), e.message);
    assert.doesNotMatch(e.message, /\/|\\|ENOTDIR|rename/, 'no path, nor Node’s words');
    assert.equal(e.cause, undefined, 'nor a cause that holds them');
    assert.match(e.message, /\bhost\.example\.com\b/, 'it names the host');
    assert.match(e.message, /\. \S.+\.$/, 'what happened, then what to do next');
  } finally {
    r.done();
  }
});

/**
 * What a file of this Postbox’s own for its hosts that it can’t read leaves the caller: Postbox’s words, naming the host,
 * with Node’s code and no path here, no cause holding one, and a turn’s start saying the same. @param {any} r @param {any} e
 */
function inPostboxWordsOnly(r, e) {
  assert.ok(e instanceof Error, 'it rejects');
  assert.ok(!(e instanceof SshFailure), 'not a host’s failure: what’s decided from one isn’t, as before');
  assert.equal(e.code, 'EACCES', 'its code is kept');
  assert.ok(!e.message.includes(r.dataDir), e.message);
  assert.doesNotMatch(e.message, /\/|\\|EACCES|permission denied|open/i, 'no path, nor Node’s words');
  assert.equal(e.cause, undefined, 'nor a cause that holds them');
  assert.match(e.message, /\bhost\.example\.com\b/, 'it names the host');
  assert.match(e.message, /\. \S.+\.$/, 'what happened, then what to do next');
  assert.equal(startFailure(e, 'host.example.com'), e, 'a turn’s start passes it on as it is');
}

const ROOT = process.getuid?.() === 0 && 'root reads a file of mode 000';

test('#732: a host whose token this computer can’t read gives the caller Postbox’s words, with no path of this computer', { skip: ROOT }, async (t) => {
  const r = rig({ attach: 'daemon' });
  const file = tokenFile(r.dataDir, 'h1');
  chmodSync(file, 0o000);
  t.after(() => chmodSync(file, 0o600));
  try {
    inPostboxWordsOnly(r, await r.mgr.ensureWelcome('h1').catch((f) => f));
  } finally {
    r.done();
  }
});

test('#732: a link whose instance file this computer can’t read gives the caller Postbox’s words, with no path of this computer', { skip: ROOT }, async (t) => {
  const r = rig({ attach: 'daemon' });
  const file = join(r.dataDir, INSTANCE_FILE);
  writeFileSync(file, `${'c'.repeat(32)}\n`, { mode: 0o000 });
  t.after(() => chmodSync(file, 0o600));
  try {
    inPostboxWordsOnly(r, await r.mgr.ensureWelcome('h1').catch((f) => f));
  } finally {
    r.done();
  }
});
