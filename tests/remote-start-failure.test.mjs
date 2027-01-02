// What a host turn whose start failed at the host’s link leaves (#732): its failed reply, the session’s need and the
// store’s log keep the failure’s kind in Postbox’s own words, never ssh’s stderr from this computer, which can name a
// path here (a bad ~/.ssh/config, the known_hosts line of a changed key). tests/remote-turns.test.mjs says how the rig
// works; the host’s status keeps ssh’s words, and isn’t touched.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyExit, FAILURE_KINDS, SshFailure } from '../server/remote/ssh-failures.mjs';
import { failedNote } from '../server/turns.mjs';
import { HOST, messageOf, rig, settled, starts, until } from './remote-turns-helpers.mjs';

/** A path of this computer, as ssh’s stderr can quote one. */
const HERE_PATH = /\/Users\/someone|\.ssh\/|known_hosts/;

const CASES = /** @type {const} */ ([
  ['a bad ~/.ssh/config', '/Users/someone/.ssh/config: terminating, 1 bad configuration options\n', 'failed'],
  [
    'a changed host key',
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\n@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\nOffending ECDSA key in /Users/someone/.ssh/known_hosts:12\nHost key verification failed.\n',
    'host-key',
  ],
]);

for (const [name, stderr, kind] of CASES)
  test(`#732: a host turn whose start ssh ends at 255 with ${name} stores no path of this computer, and its agent’s next turn is given none`, async () => {
    const r = rig();
    const failure = classifyExit({ destination: HOST, code: 255, signal: null, stderr });
    assert.equal(failure.kind, kind);
    assert.match(`${failure.message} ${failure.next}`, HERE_PATH, 'ssh’s own words name a path here');
    const said = `${failure.message}|${failure.next}`;
    /** @type {any[]} */
    const events = [];
    r.store.subscribe((/** @type {any} */ ev) => events.push(ev));
    const welcome = r.hosts.ensureWelcome;
    r.hosts.ensureWelcome = async () => {
      throw failure;
    };
    r.rt.sendMessage(r.t.id, { text: 'hi' });
    await until(() => r.store.items(r.t.id).some((i) => i.kind === 'agent' && i.status === 'failed'), 'the failed reply');
    await settled(r);
    const reply = r.store.items(r.t.id).find((i) => i.kind === 'agent' && i.status === 'failed');
    assert.doesNotMatch(JSON.stringify(reply), HERE_PATH, 'no path of this computer on the stored reply (error, next, remote)');
    assert.doesNotMatch(failedNote(reply), HERE_PATH, 'nor in what an agent reads of it');
    assert.doesNotMatch(JSON.stringify(r.store.state), HERE_PATH, 'nor in the state: the session’s need, the notifications');
    assert.doesNotMatch(JSON.stringify(events), HERE_PATH, 'nor in any event the store’s log keeps');
    assert.match(reply.error, /this turn didn’t start\. .+/, 'what happened, then what to do next');
    assert.ok(reply.error.includes(HOST), 'it names the host');
    assert.doesNotMatch(reply.error, /ssh said/);
    assert.equal(`${failure.message}|${failure.next}`, said, 'the host manager’s failure, the host’s status, keeps ssh’s words');
    // The host is back: the agent’s next turn starts, and nothing it’s given names a path here.
    r.hosts.ensureWelcome = welcome;
    r.rt.sendMessage(r.t.id, { text: 'again' });
    await until(() => starts(r.d).length === 1, 'the next turn’s start');
    assert.doesNotMatch(messageOf(starts(r.d)[0]), HERE_PATH);
    assert.doesNotMatch(JSON.stringify(r.d.received), HERE_PATH, 'nor anything sent to the host');
    r.d.end(starts(r.d)[0].turn);
    await settled(r);
  });

test('#732: every failure kind has Postbox’s own sentences for a failed start, with its kind and code kept, and anything else is left as it is', async () => {
  const { START_FAILURE_KINDS, startFailure } = await import('../server/remote/start-failure.mjs');
  for (const kind of Object.keys(FAILURE_KINDS)) {
    assert.ok(START_FAILURE_KINDS.includes(kind), `${kind} has a case here`);
    const e = Object.assign(
      new SshFailure(/** @type {any} */ (kind), 'ssh said: “/Users/someone/.ssh/config: terminating”', 'see /Users/someone/.ssh/known_hosts, line 12', {
        code: 255,
        stderr: '/Users/someone/.ssh/config: terminating',
      }),
      { code: 'set-later' },
    );
    const kept = startFailure(e, 'gpu-box');
    assert.ok(kept instanceof SshFailure);
    assert.notEqual(kept, e, 'a copy: the host’s status keeps its own');
    assert.equal(kept.kind, kind);
    assert.equal(kept.retry, e.retry);
    assert.equal(kept.code, 'set-later');
    assert.match(kept.message, /^.+gpu-box.+ this turn didn’t start\. .+/, `${kind}: what happened, then what to do next`);
    assert.ok(kept.message.endsWith(kept.next));
    assert.doesNotMatch(JSON.stringify({ ...kept, message: kept.message }), HERE_PATH);
    assert.match(e.message, HERE_PATH, 'the original is unchanged');
  }
  assert.match(startFailure(new SshFailure('failed', 'x', 'y', { code: 255 }), 'gpu-box').message, /\(ssh exited with 255\)/);
  const other = Object.assign(new Error('Postbox has closed its host connections.'), { code: 'closed' });
  assert.equal(startFailure(other, 'gpu-box'), other);
});

test('#732: a failed start’s reply warns of interception for a changed host key, and not for a new one', async () => {
  const { startFailure } = await import('../server/remote/start-failure.mjs');
  const changed = classifyExit({ destination: HOST, code: 255, signal: null, stderr: CASES[1][1] });
  const fresh = classifyExit({ destination: HOST, code: 255, signal: null, stderr: 'Host key verification failed.\n' });
  assert.equal(changed.detail.changed, true);
  assert.equal(fresh.detail.changed, undefined);
  const INTERCEPTED = /intercepting/;
  assert.match(changed.message, INTERCEPTED, 'ssh’s own words for a changed key warn of it');
  assert.match(startFailure(changed, HOST).message, INTERCEPTED, 'so the reply does too');
  assert.doesNotMatch(startFailure(fresh, HOST).message, INTERCEPTED, 'a key new to this computer isn’t a sign of it');
  assert.doesNotMatch(startFailure(changed, HOST).message, HERE_PATH);
});

/**
 * What a turn’s start said for each failure kind at 93744de17, before the sentences took the caller’s words (#732), on
 * gpu-box with ssh exiting 255 unless the case says otherwise. A turn’s start says these byte for byte.
 */
const AT_START_93744 = Object.freeze({
  'sign-in': 'Postbox couldn’t sign in to gpu-box, so this turn didn’t start. Sign in to it once in a terminal with ssh, then press Retry.',
  'host-key':
    'ssh doesn’t know gpu-box’s host key yet, and won’t accept a new one without asking, so this turn didn’t start. Open gpu-box in Settings › Hosts to see how to check and accept it, then press Retry.',
  unreachable:
    'Postbox couldn’t reach gpu-box, so this turn didn’t start. Check that it’s running and that this computer can reach its network, then press Retry.',
  'not-installed':
    'This Postbox’s host program isn’t installed on gpu-box, so this turn didn’t start. Install it from gpu-box’s card in Settings › Hosts, then press Retry.',
  'could-not-start':
    'Postbox’s host program is on gpu-box, but the host’s login shell couldn’t start it, so this turn didn’t start. Open gpu-box in Settings › Hosts to see what the host said, fix that there, then press Retry.',
  version:
    'The Postbox daemon on gpu-box speaks another version of the protocol, so this turn didn’t start. Install this Postbox’s version from gpu-box’s card in Settings › Hosts, then press Retry.',
  'bad-token':
    'The daemon on gpu-box didn’t accept this Postbox’s token, so this turn didn’t start. Reinstall Postbox from gpu-box’s card in Settings › Hosts, then press Retry.',
  busy: 'Another Postbox is using gpu-box, so this turn didn’t start. Take over gpu-box from its card in Settings › Hosts, then press Retry.',
  'no-node':
    'Postbox’s host program needs Node 22 or later on gpu-box, and didn’t find it, so this turn didn’t start. Install Node 22 or later there, or set its Node path in gpu-box’s settings, then press Retry.',
  settings: 'Postbox can’t connect to gpu-box with its settings, so this turn didn’t start. Change them in gpu-box’s settings, then press Retry.',
  ended:
    'The Postbox daemon on gpu-box closed the connection, so this turn didn’t start. Press Retry. If it ends the same way, open gpu-box in Settings › Hosts to see what the host said.',
  failed:
    'Postbox’s host program failed on gpu-box, or ssh failed on the way there (ssh exited with 255), so this turn didn’t start. Open gpu-box in Settings › Hosts to see what ssh or the host said, then press Retry.',
  'no-such-kind':
    'Postbox’s host program failed on gpu-box, or ssh failed on the way there (ssh exited with 255), so this turn didn’t start. Open gpu-box in Settings › Hosts to see what ssh or the host said, then press Retry.',
  'host-key, changed':
    'gpu-box’s host key has changed since this computer last connected, so ssh refused it, and this turn didn’t start. The host may have been rebuilt, or someone may be intercepting the connection. Check the new key with whoever runs gpu-box before you trust it, then open gpu-box in Settings › Hosts to see what to do, and press Retry.',
  'failed, on a signal':
    'Postbox’s host program failed on gpu-box, or ssh failed on the way there (ssh ended on SIGTERM), so this turn didn’t start. Open gpu-box in Settings › Hosts to see what ssh or the host said, then press Retry.',
  'failed, no status':
    'Postbox’s host program failed on gpu-box, or ssh failed on the way there, so this turn didn’t start. Open gpu-box in Settings › Hosts to see what ssh or the host said, then press Retry.',
});

test('#732: a turn’s start says what it said before, word for word, for every failure kind and an unknown one', async () => {
  const { startFailure } = await import('../server/remote/start-failure.mjs');
  const failure = (/** @type {string} */ kind, /** @type {object} */ detail) =>
    new SshFailure(/** @type {any} */ (kind), 'ssh said: “/Users/someone/.ssh/config: terminating”', 'see /Users/someone/.ssh/known_hosts:12', {
      stderr: '/Users/someone/.ssh/config: terminating',
      ...detail,
    });
  const cases = [
    ...[...Object.keys(FAILURE_KINDS), 'no-such-kind'].map((kind) => [kind, failure(kind, { code: 255 })]),
    ['host-key, changed', failure('host-key', { code: 255, changed: true })],
    ['failed, on a signal', failure('failed', { code: null, signal: 'SIGTERM' })],
    ['failed, no status', failure('failed', {})],
  ];
  for (const [name, e] of cases) {
    assert.ok(Object.hasOwn(AT_START_93744, name), `${name} has a case here`);
    const kept = startFailure(e, 'gpu-box');
    assert.equal(kept.message, AT_START_93744[name], name);
    assert.ok(kept.message.endsWith(` ${kept.next}`), `${name}: what to do next ends it`);
  }
});

test('#732: an install’s failure that is Postbox’s own for a host that’s gone goes on as it was, and one of Node’s is reworded', async () => {
  const { installFailure } = await import('../server/remote/start-failure.mjs');
  const gone = Object.assign(new Error('That host doesn’t exist. It may have been removed.'), { code: 'no-host' });
  assert.equal(installFailure(gone, 'gpu-box'), gone, 'its words name no path, and its caller decides by its code');
  const node = Object.assign(new Error("EACCES: permission denied, open '/Users/someone/.postbox/remote-tokens/h1'"), { code: 'EACCES' });
  const said = installFailure(node, 'gpu-box');
  assert.notEqual(said, node);
  assert.equal(said.code, 'EACCES');
  assert.doesNotMatch(said.message, HERE_PATH);
});
