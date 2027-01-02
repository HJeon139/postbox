// What a failed install from a reply leaves on it (#732): the failure’s kind and Postbox’s own sentence for it, never
// the installer’s text, which can quote ssh’s stderr from this computer and so a path here. The page that clicked
// still gets that text, in the route’s answer. Over tests/remote-e2e-install-rig.mjs’s fake ssh.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INSTALL_REFUSAL_KINDS, refusalOf } from '../server/remote/install-refusal.mjs';
import { FAILURE_KINDS } from '../server/remote/ssh-failures.mjs';
import { click, failedTurn } from './remote-install-reconnect-rig.mjs';

/** Every patch written to a reply, as the store keeps it. @param {any} p */
function patchesOf(p) {
  const patch = p.rt.threads.patchItem.bind(p.rt.threads);
  /** @type {any[]} */
  const seen = [];
  p.rt.threads.patchItem = (/** @type {string} */ t, /** @type {string} */ i, /** @type {any} */ patchOf) => {
    seen.push(patchOf);
    return patch(t, i, patchOf);
  };
  return seen;
}

/** A path of this computer, as ssh’s stderr can quote one. */
const HERE_PATH = /\/Users\/someone|\.ssh\/|known_hosts/;

for (const [name, stderr, kind] of /** @type {const} */ ([
  ['a bad ~/.ssh/config', '/Users/someone/.ssh/config: terminating, 1 bad configuration options\n', 'failed'],
  [
    'a changed host key',
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\n@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\nOffending ECDSA key in /Users/someone/.ssh/known_hosts:12\nHost key verification failed.\n',
    'host-key',
  ],
]))
  test(`#732: an install ssh ends at 255 with ${name} leaves no path of this computer on the stored reply, and the confirm still gets ssh’s words`, async () => {
    const { p, it } = await failedTurn({ fail: { code: 255, stderr } });
    try {
      const seen = patchesOf(p);
      await assert.rejects(click(p.rt, p.threadId, it.id), (/** @type {any} */ e) => {
        assert.equal(e.code, kind);
        assert.match(`${e.message} ${e.next}`, HERE_PATH, 'the page that clicked gets the installer’s own words');
        return true;
      });
      const after = p.store.item(p.threadId, it.id);
      assert.equal(after.status, 'failed', 'not retried');
      assert.doesNotMatch(JSON.stringify(after), HERE_PATH, 'no path of this computer on the stored reply');
      assert.equal(after.remote.install.kind, kind, 'the failure’s kind');
      assert.equal(typeof after.remote.install.error, 'string');
      assert.equal(typeof after.remote.install.next, 'string');
      assert.ok(seen.length > 0, 'the install was noted on the reply');
      assert.doesNotMatch(JSON.stringify(seen), HERE_PATH, 'nor in any patch the store keeps');
    } finally {
      await p.done();
    }
  });

test('#732: every kind hostRefusal can set has Postbox’s own sentences for the reply, and an unknown one says only that it failed', () => {
  for (const kind of [...Object.keys(FAILURE_KINDS), 'host-renamed-busy']) {
    assert.ok(INSTALL_REFUSAL_KINDS.includes(kind), `${kind} has a case here`);
    const kept = refusalOf(Object.assign(new Error('/Users/someone/.ssh/config: terminating'), { status: 502, code: kind, next: 'see /Users/someone' }));
    assert.equal(kept.kind, kind);
    assert.ok(kept.error && kept.next, `${kind}: what happened and what to do next`);
    assert.doesNotMatch(JSON.stringify(kept), HERE_PATH);
  }
  const error = console.error;
  console.error = () => {};
  try {
    for (const e of [Object.assign(new Error('/Users/someone/x'), { status: 502, code: 'something-new' }), new TypeError('/Users/someone/y')]) {
      const kept = refusalOf(e);
      assert.equal(kept.kind, 'unknown');
      assert.match(kept.error, /didn’t install there/);
      assert.doesNotMatch(JSON.stringify(kept), HERE_PATH);
    }
  } finally {
    console.error = error;
  }
});
