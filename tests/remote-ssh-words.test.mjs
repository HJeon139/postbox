// ssh’s own words stay off every route an agent, an item or the log reads (#732), past a turn’s start
// (tests/remote-start-failure.test.mjs): a failure’s text can quote ssh’s stderr from this computer, which can name a
// path here. The host’s status keeps them, and isn’t touched. ssh never runs: each failure is classified from stderr.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import { closeElsewhere } from '../server/child-move.mjs';
import { closeAt, folderAt } from '../server/child-places.mjs';
import { startAgent } from '../server/children.mjs';
import { askPlace } from '../server/remote/hosts-places.mjs';
import { classifyExit, SshFailure } from '../server/remote/ssh-failures.mjs';
import { receiveFile } from '../server/remote/transfers.mjs';
import { trying } from './model-try-fixture.mjs';
import { HOST, rig, running, settled, until } from './remote-turns-helpers.mjs';
import { tempDir } from './temp-dirs.mjs';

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

/**
 * Time runs eight days at each look, past the longest wait for a host (a branch brought back waits a week), so each
 * wait runs out at its first failure. @param {import('node:test').TestContext} t
 */
function daysPass(t) {
  let now = Date.UTC(2027, 0, 1);
  t.mock.method(Date, 'now', () => {
    now += 8 * 24 * 3_600_000;
    return now;
  });
}

/**
 * Host h1, whose daemon answers each `place` with `answer(msg)`, and which fails with `failure` once `reachable` runs
 * out; h2 is never reachable. @param {SshFailure} failure @param {{ answer?: (msg: any) => any, reachable?: number }} [o]
 */
function hostsFailing(failure, { answer = () => null, reachable = 0 } = {}) {
  const link = Object.assign(new EventEmitter(), {
    connected: true,
    send: (/** @type {any} */ msg) => {
      const a = msg.type === 'place' ? answer(msg) : null;
      if (a) queueMicrotask(() => link.emit('message', { type: 'placed', id: msg.id, ...a }));
      return true;
    },
  });
  let welcomes = 0;
  return {
    need() {},
    release() {},
    destinationOf: () => HOST,
    link: () => link,
    ensureWelcome: async (/** @type {string} */ hostId) => {
      if (hostId === 'h1' && welcomes++ < reachable) return { home: '/home/user' };
      throw failure;
    },
  };
}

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

test('#732: a host ask for a temporary agent’s folder that runs out of time throws Postbox’s words, as a plain error', async (t) => {
  daysPass(t);
  for (const failure of FAILURES()) {
    const e = await askPlace(hostsFailing(failure), 'h1', { do: 'drop', place: {} }, { againMs: 1 }).catch((err) => err);
    assert.ok(e instanceof Error && !(e instanceof SshFailure), 'a plain Error, as before');
    assert.equal(e.final, undefined);
    assert.ok(e.message.includes(HOST), e.message);
    assert.match(e.message, /\. .+/, 'what happened, then what to do next');
    assert.doesNotMatch(e.message, HERE_PATH);
  }
});

const place = { folder: '/home/user/w', dir: '/home/user/w', repo: '/srv/app', branch: 'postbox/brisk-otter', base: 'a'.repeat(40), repos: ['/srv/app'] };

test('#732: start_agent whose host is lost while the agent’s folder is made there refuses without ssh’s words', async (t) => {
  for (const failure of FAILURES()) {
    const { rt, hosts, se } = rig();
    t.after(() => rt.remote.close());
    const parent = se();
    const welcome = hosts.ensureWelcome;
    let welcomes = 0;
    hosts.ensureWelcome = async () => {
      if (welcomes++ === 0) return welcome(); // the parent’s folder there is found, then the host is lost
      throw failure;
    };
    daysPass(t);
    const turn = { id: 'tr_1', sessionId: parent.id, threadId: parent.threadId, steps: [], abort: new AbortController() };
    const answer = await startAgent(rt, parent.id, turn, { task: 'Read the notes' });
    t.mock.restoreAll();
    assert.equal(answer.ok, false);
    assert.ok(welcomes > 1, 'the host was asked to make the folder');
    assert.ok(answer.message.includes(HOST), answer.message);
    assert.doesNotMatch(answer.message, HERE_PATH);
  }
});

test('#732: closing a temporary agent on a host that can’t be reached says why without ssh’s words', async (t) => {
  daysPass(t);
  for (const failure of FAILURES()) {
    const rt = { remote: { hosts: hostsFailing(failure) } };
    const left = await closeAt(rt, { remote: { hostId: 'h1' }, child: { place } }, 'x');
    assert.equal(left.branch, place.branch);
    assert.ok(left.why?.includes(HOST), left.why);
    assert.doesNotMatch(String(left.why), HERE_PATH);
  }
});

test('#732: a temporary agent’s branch that can’t come back from a host, or whose close there fails, says why without ssh’s words', async (t) => {
  daysPass(t);
  const root = tempDir('pb-ssh-words-');
  const back = { hostId: 'h2', repo: '/srv/app', name: 'brisk-otter', base: 'a'.repeat(40) };
  for (const failure of FAILURES()) {
    const ends = (/** @type {any} */ o) => ({ hosts: hostsFailing(failure, o), root, inUse: () => false });
    // Its parent’s host can’t be reached to take the branch back.
    const closed = { left: { branch: place.branch, files: [], more: 0 }, bundle: null };
    const untaken = await closeElsewhere(ends({ answer: () => closed, reachable: 1 }), { at: 'h1', place, back, message: 'x' });
    assert.match(String(untaken.why), /couldn’t come back/);
    assert.ok(untaken.why?.includes(HOST), untaken.why);
    assert.doesNotMatch(String(untaken.why), HERE_PATH);
    // Its branch’s bundle can’t be read from its own host once the close there has answered.
    const bundled = { ...closed, bundle: { transfer: 'tf_1', size: 10, sha256: 'b'.repeat(64) } };
    const unread = await closeElsewhere(ends({ answer: () => bundled, reachable: 1 }), { at: 'h1', place, back, message: 'x' });
    assert.match(String(unread.why), /couldn’t come back/);
    assert.ok(unread.why?.includes(HOST), unread.why);
    assert.doesNotMatch(String(unread.why), HERE_PATH);
    // Its own host can’t be reached to close it: the close throws, and its words are logged.
    const unclosed = await closeElsewhere(ends(), { at: 'h1', place, back, message: 'x' }).catch((e) => e);
    assert.ok(unclosed instanceof Error);
    assert.ok(unclosed.message.includes(HOST), unclosed.message);
    assert.doesNotMatch(unclosed.message, HERE_PATH);
  }
});

test('#732: a file from a host that can’t be reached fails in Postbox’s words', async (t) => {
  daysPass(t);
  const to = join(tempDir('pb-ssh-words-'), 'in.bundle');
  for (const failure of FAILURES()) {
    const e = await receiveFile(hostsFailing(failure), 'h1', { transfer: 'tf_1', size: 10, sha256: 'b'.repeat(64) }, to, { againMs: 1 }).catch((err) => err);
    assert.ok(e instanceof Error && !(e instanceof SshFailure), 'a plain Error, as before');
    assert.match(e.message, /^Nothing moved for \d+ min: /);
    assert.ok(e.message.includes(HOST), e.message);
    assert.doesNotMatch(e.message, HERE_PATH);
  }
});

test('#732: a host renamed or given new settings whose link can’t be refreshed logs its kind and name, not ssh’s words', async (t) => {
  for (const failure of FAILURES()) {
    const { rt, hosts, host } = rig();
    t.after(() => rt.remote.close());
    /** @type {string[]} */
    const logged = [];
    const log = t.mock.method(console, 'error', (/** @type {any[]} */ ...a) => logged.push(a.join(' ')));
    hosts.refresh = async () => {
      throw failure;
    };
    await hosts.ensureWelcome(); // connected, so new settings it enforces go now
    rt.updateHost(host.id, { settings: { ...host.settings, idleTimeout: 2 * 60 * 60_000 } });
    rt.updateHost(host.id, { name: 'gpu-box.example.com' });
    await until(() => logged.length === 2, 'the log lines');
    log.mock.restore();
    for (const line of logged) {
      assert.ok(line.includes(HOST), line);
      assert.ok(line.includes(failure.kind), line);
      assert.doesNotMatch(line, HERE_PATH);
    }
  }
});
