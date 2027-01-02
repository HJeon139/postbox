// ssh’s own words stay off every route an agent, an item or the log reads (#732), past a turn’s start
// (tests/remote-start-failure.test.mjs): a failure’s text can quote ssh’s stderr from this computer, which can name a
// path here. The host’s status keeps them, and isn’t touched. ssh never runs: each failure is classified from stderr.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folderAt } from '../server/child-places.mjs';
import { startAgent } from '../server/children.mjs';
import { classifyExit, SshFailure } from '../server/remote/ssh-failures.mjs';
import { trying } from './model-try-fixture.mjs';
import { HOST, rig, running, settled } from './remote-turns-helpers.mjs';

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

test('#732: start_agent on a host that can’t be reached refuses without ssh’s words, and its folder’s failure keeps its kind', async (t) => {
  for (const failure of FAILURES()) {
    const { rt, hosts, se } = rig();
    t.after(() => rt.remote.close());
    const parent = se();
    hosts.ensureWelcome = async () => {
      throw failure;
    };
    const persona = rt.persona(parent.personaId);
    const lost = await folderAt(rt, persona, rt.store.state.projects.p1).catch((e) => e);
    assert.ok(lost instanceof SshFailure);
    assert.deepEqual([lost.kind, lost.retry], [failure.kind, failure.retry], 'decided as before');
    const turn = { id: 'tr_1', sessionId: parent.id, threadId: parent.threadId, steps: [], abort: new AbortController() };
    const answer = await startAgent(rt, parent.id, turn, { task: 'Read the notes' });
    assert.equal(answer.ok, false);
    assert.ok(answer.message.includes(HOST), answer.message);
    assert.doesNotMatch(answer.message, HERE_PATH);
    assert.doesNotMatch(answer.message, /ssh said/);
  }
});

test('#732: a link that gives up mid-turn leaves a reply with none of ssh’s words, and an agent reads none', async () => {
  for (const failure of FAILURES()) {
    const r = rig();
    const events = /** @type {any[]} */ ([]);
    r.store.subscribe((/** @type {any} */ ev) => events.push(ev));
    await running(r);
    r.link.destination = HOST; // as the host’s link names it
    r.link.connected = false;
    r.link.emit('error', failure);
    await settled(r);
    const reply = r.store.items(r.t.id).find((i) => i.kind === 'agent');
    assert.ok(reply?.error, 'the reply says what happened');
    assert.ok(reply.error.includes(HOST), reply.error);
    assert.doesNotMatch(JSON.stringify(reply), HERE_PATH, 'no path of this computer on the stored reply');
    assert.doesNotMatch(JSON.stringify(r.store.state), HERE_PATH, 'nor in the state');
    assert.doesNotMatch(JSON.stringify(events), HERE_PATH, 'nor in any event the store’s log keeps');
    assert.match(`${failure.message} ${failure.next}`, HERE_PATH, 'the link’s own failure, the host’s status, keeps ssh’s words');
    r.rt.remote.close();
  }
});
