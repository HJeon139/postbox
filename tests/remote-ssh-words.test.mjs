// ssh’s own words stay off every route an agent, an item or the log reads (#732), past a turn’s start
// (tests/remote-start-failure.test.mjs): a failure’s text can quote ssh’s stderr from this computer, which can name a
// path here. The host’s status keeps them, and isn’t touched. ssh never runs: each failure is classified from stderr.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyExit } from '../server/remote/ssh-failures.mjs';
import { trying } from './model-try-fixture.mjs';
import { HOST } from './remote-turns-helpers.mjs';

/** A path of this computer, as ssh’s stderr can quote one. */
const HERE_PATH = /\/Users\/someone|\.ssh\/|known_hosts/;

/** ssh exits 255 on a bad ~/.ssh/config, or on a changed host key, whose line in known_hosts goes in `next`. */
const FAILURES = () => [
  classifyExit({ destination: HOST, code: 255, signal: null, stderr: '/Users/someone/.ssh/config: terminating, 1 bad configuration options\n' }),
  classifyExit({
    destination: HOST,
    code: 255,
    signal: null,
    stderr:
      '@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\n@@@\nOffending ECDSA key in /Users/someone/.ssh/known_hosts:12\nHost key verification failed.\n',
  }),
];

test('the failures here quote a path of this computer, in their message or in what to do next', () => {
  for (const f of FAILURES()) assert.match(`${f.message} ${f.next}`, HERE_PATH);
});

test('#732: a model try or an advisor’s ask on a host that can’t be reached names the host, and none of ssh’s words', async () => {
  for (const failure of FAILURES()) {
    const hosts = { need() {}, release() {}, ensureWelcome: async () => Promise.reject(failure) };
    const { tries } = await trying('claude-code', () => assert.fail('nothing starts here'), { hosts });
    const tried = await tries.try('claude-code', 'ho_1', 'm-1');
    assert.equal(tried.ended, 'unclear', 'it says nothing of the model, as before');
    assert.match(String(tried.why), /build-box.*\. \S.+/, 'what happened, then what to do next');
    assert.doesNotMatch(String(tried.why), HERE_PATH);
    const asked = await tries.ask('claude-code', 'ho_1', 'm-1', { prompt: 'Q' }, new AbortController().signal);
    assert.equal(asked.text, undefined);
    assert.ok(asked.why?.includes('build-box'));
    assert.doesNotMatch(String(asked.why), HERE_PATH, 'nor in what the asking agent reads');
  }
});
