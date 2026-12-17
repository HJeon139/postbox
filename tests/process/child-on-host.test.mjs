// A temporary agent on a host (#1614): what keeps it there when its turn there is over but its task isn’t, whose rules it
// has, which harnesses it can run on, and how Postbox asks its host for its folder over a connection that can drop.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { readDirsOf, ruleFolders } from '../../server/child-grants.mjs';
import { cantRunOn } from '../../server/child-harness.mjs';
import { closeAt, openAt } from '../../server/child-places.mjs';
import { hostRulesOf } from '../../server/host-rules.mjs';
import { askPlace } from '../../server/remote/hosts-places.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { childSession, parentIdle, sessionOf, setup, start, told, turnsOf, until, waits } from './child-room.mjs';

test('one whose turn left a job running on its host stays until the job has ended', async () => {
  const r = setup();
  const job = { id: 'b1', command: 'npm test', state: 'running', host: { hostId: 'h1', turn: 't1' } };
  r.play.child.push(async () => void r.rt.sessions.update(childSession(r).id, { jobs: [job] }));
  start(r);
  await waits(r);
  r.rt.sessions.update(childSession(r).id, { jobs: [] });
  r.rt.bus.emit('schedule.ended', {});
  await r.gone();
});

test('what it left running on its host is stopped before its folder there is closed', async () => {
  const r = setup();
  const job = { id: 'b1', command: 'npm test', state: 'running', host: { hostId: 'h1', turn: 't1' } };
  r.play.child.push(async () => void r.rt.sessions.update(childSession(r).id, { jobs: [job] }));
  start(r);
  await waits(r);
  const { folder } = r.child();
  /** @type {boolean[]} */
  const folderThere = [];
  const drop = r.rt.remote.dropJobs.bind(r.rt.remote);
  r.rt.remote.dropJobs = (/** @type {string[]} */ ids) => {
    folderThere.push(existsSync(folder));
    return drop(ids);
  };
  r.rt.stop(sessionOf(r, 'planner').id, { by: 'you' });
  await r.gone();
  assert.equal(folderThere[0], true);
});

test('one whose host was lost stays to go on there, and its parent hears why', async () => {
  const r = setup();
  r.play.child.push(
    async () => void r.rt.sessions.update(childSession(r).id, { remoteTurn: { hostId: 'h1', state: 'interrupted', resume: { why: 'interrupted' } } }),
  );
  start(r);
  await waits(r);
  await parentIdle(r);
  assert.match((await until(() => told(r)[0], 'its parent to hear')).text, /waits for its host, to go on with its turn there/);
  r.rt.sessions.update(childSession(r).id, { remoteTurn: { hostId: 'h1', state: 'done', resume: null } });
  r.rt.bus.emit('schedule.ended', {});
  await r.gone();
});

test('one Postbox stopped because its host went silent failed: the person didn’t stop it', async () => {
  const r = setup();
  r.play.child.push((c) => new Promise((done) => c.signal.addEventListener('abort', () => done(undefined))));
  start(r);
  await until(() => turnsOf(r, 'child')[0], 'its turn');
  const se = childSession(r);
  const turn = r.rt.turns.get(se.id);
  r.rt.sessions.update(se.id, { remoteTurn: { hostId: 'h1', state: 'hung', rtTurn: turn.id, message: 'Stopped: no output for 30 minutes' } });
  r.rt.stop(se.id, { by: 'hung', why: 'Stopped: no output for 30 minutes' });
  await r.gone();
  await until(() => r.results().length, 'the result');
  assert.match(r.results()[0], /failed before it finished the task you gave it \(Stopped: no output for 30 minutes\)/);
});

test('its rules on a host are those of the agent the person added', () => {
  const personas = /** @type {Record<string, any>} */ ({
    top: { id: 'top', hostRules: [{ hostId: 'h1', rule: 'Bash(npm test:*)' }] },
    kid: { id: 'kid', child: { parent: 'top' } },
    grandkid: { id: 'grandkid', child: { parent: 'kid' } },
  });
  const rt = { persona: (/** @type {string} */ id) => personas[id] };
  assert.deepEqual(hostRulesOf(rt, 'grandkid', 'h1'), ['Bash(npm test:*)']);
  assert.deepEqual(hostRulesOf(rt, 'grandkid', 'h2'), []);
});

test('on a host it can run on a harness that’s there, and an agent that names another hears which are', () => {
  const there = ['claude-code', 'codex'];
  const placement = (/** @type {any} */ _remote, /** @type {string} */ b) => {
    if (!there.includes(b)) throw new Error('not there');
    return { hostId: 'h1' };
  };
  // Kiro is on this computer, which says nothing of the host.
  const rt = { adapters: { runsHere: () => true }, placement: { placement } };
  const parent = { backend: 'claude-code', tools: ['shell', 'web.fetch'], permissionMode: 'auto', remote: { hostId: 'h1' } };
  assert.equal(cantRunOn(rt, 'codex', parent), null);
  assert.match(cantRunOn(rt, 'kiro-cli', parent) ?? '', /isn’t on your host\. Here: claude-code, codex\./);
  assert.equal(cantRunOn(rt, 'kiro-cli', { ...parent, remote: null }), null);
});

const REAL = { 'claude-code': CLAUDE_CODE_CAPABILITIES };

/** A room whose temporary agent waits, marked as on a host, with a worktree there whose paths are folders here. */
async function onHost() {
  const r = setup({ harnesses: REAL });
  const other = tempDir('pb-child-host-');
  let finish = () => {};
  r.play.child.push(() => new Promise((done) => void (finish = () => done(undefined))));
  start(r);
  await until(() => turnsOf(r, 'child')[0], 'its turn');
  const here = r.child().child.place;
  const put = (/** @type {any} */ place, /** @type {any} */ remote) => r.store.emit('persona', { ...r.child(), remote, child: { ...r.child().child, place } });
  put({ folder: other, dir: other, repo: r.folder, branch: here.branch, base: here.base, repos: [r.folder] }, { hostId: 'h1' });
  const end = async () => {
    put(here, null);
    finish();
    await r.gone();
  };
  return { r, other, end };
}
const settingsIn = (/** @type {string} */ dir) => join(dir, '.claude', 'settings.local.json');

test('a path its host names is never one on this computer: no rule is saved there, and nothing there may be read', async () => {
  const { r, other, end } = await onHost();
  const { id } = sessionOf(r, 'planner');
  await r.rt.changePermissionRule({ sessionId: id, where: 'local', behavior: 'allow', rule: 'Bash(npm publish:*)' });
  assert.match(readFileSync(settingsIn(r.folder), 'utf8'), /npm publish/, 'the rule is saved for the agent asked for');
  assert.equal(existsSync(settingsIn(other)), false);
  const kid = r.rt.persona(r.child().id);
  const folders = await ruleFolders(r.rt, kid, r.store.state.projects.p1, r.rt.adapters.get('claude-code'));
  assert.deepEqual(folders, [r.folder], 'nor for an Always allow on one of its calls');
  assert.deepEqual(readDirsOf(r.rt, childSession(r)), []);
  await end();
});

test('a temporary agent stays on the computer it was started on, where its files are', async () => {
  const { r, end } = await onHost();
  assert.throws(() => r.rt.updatePersona(r.child().id, { remote: null }), /temporary agent, so it stays where it was started/);
  await end();
});

test('a host that answers with another folder or branch than it was asked for starts nothing', async () => {
  const name = 'th_1-brisk-otter';
  const branch = 'postbox/brisk-otter';
  const dir = `/h/postbox-work/children/${name}`;
  const good = { folder: `${dir}/web`, dir, repo: '/h/p', branch, base: 'a'.repeat(40), repos: ['/h/p'] };
  const ask = (/** @type {any} */ place) => {
    const { hosts } = manager([{ type: 'placed', place }]);
    return openAt({ remote: { hosts } }, { remote: { hostId: 'h1' } }, { folder: '/h/p/web', name, branch });
  };
  await kept(async () => {
    assert.deepEqual(await ask(good), good);
    assert.equal(await ask(null), null);
    for (const bad of [
      { dir: '/h/p', folder: '/h/p' },
      { dir: `${dir}-2`, folder: `${dir}-2` },
      { folder: '/h/p' },
      { folder: `${dir}-2` },
      { branch: 'postbox/calm-heron' },
    ])
      await assert.rejects(ask({ ...good, ...bad }), /another folder or branch/, JSON.stringify(bad));
    const { hosts } = manager([{ type: 'placed', left: { branch: 'postbox/calm-heron', files: ['a'], more: 0 } }]);
    const left = await closeAt({ remote: { hosts } }, { remote: { hostId: 'h1' }, child: { place: good } }, 'x');
    assert.equal(left.branch, branch);
    assert.match(left.why ?? '', /another branch/);
  });
});

/** A host manager whose link answers each `place` with the next of `answers`: a message, or null for a lost connection. */
function manager(/** @type {any[]} */ answers) {
  /** @type {any[]} */
  const sent = [];
  const needs = new Set();
  const link = Object.assign(new EventEmitter(), {
    connected: true,
    send(/** @type {any} */ m) {
      sent.push(m);
      const a = answers.shift();
      setImmediate(() => {
        if (a) return link.emit('message', { id: m.id, ...a });
        link.connected = false;
        link.emit('state');
      });
      return true;
    },
  });
  const hosts = {
    need: (/** @type {string} */ _id, /** @type {symbol} */ why) => needs.add(why),
    release: (/** @type {string} */ _id, /** @type {symbol} */ why) => needs.delete(why),
    ensureWelcome: async () => void (link.connected = true),
    link: () => link,
  };
  return { hosts, sent, needs };
}
/** The ask’s own timers don’t keep a process alive, as the server does: without this the test’s would end before them. */
async function kept(/** @type {() => Promise<unknown>} */ run) {
  const alive = setInterval(() => {}, 1000);
  try {
    await run();
  } finally {
    clearInterval(alive);
  }
}
const drop = { do: 'drop', place: { folder: '/h/c', dir: '/h/c', repo: '/h/p', branch: 'postbox/a-b', base: 'a'.repeat(40), repos: ['/h/p'] } };

test('a connection lost while its host works is asked again with the same id, so nothing is done twice', () =>
  kept(async () => {
    const { hosts, sent, needs } = manager([null, null, { type: 'placed' }]);
    await askPlace(hosts, 'h1', drop, { againMs: 1 });
    assert.equal(sent.length, 3);
    assert.equal(new Set(sent.map((m) => m.id)).size, 1);
    assert.equal(needs.size, 0, 'and its host is let go of after');
  }));

test('a host that can’t do it says why at once, and one that never answers does in time', () =>
  kept(async () => {
    const why = manager([{ type: 'placed', why: 'fatal: no space left' }]);
    await assert.rejects(askPlace(why.hosts, 'h1', drop, { againMs: 1 }), /no space left/);
    assert.equal(why.sent.length, 1);
    const old = manager([{ type: 'error', code: 'bad-message', message: '“place” isn’t a message on this channel; send start.', id: undefined }]);
    await assert.rejects(askPlace(old.hosts, 'h1', drop, { againMs: 1 }), /an older version: update it on the host/);
    const gone = manager(Array(500).fill(null));
    await assert.rejects(askPlace(gone.hosts, 'h1', drop, { waitMs: 30, againMs: 5 }), /didn’t answer in time/);
    assert.equal(gone.needs.size, 0);
  }));
