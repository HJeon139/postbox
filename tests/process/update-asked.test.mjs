// What a click on the button beside the version does (server/update/updates.mjs; designs/architecture/live-update.md,
// “The click”): the build, the turns, the starter, and going on as before when it can’t or is canceled.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { held, sleep } from '../side-threads-fixture.mjs';
import { build, pack } from '../tar-fixture.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { github, released, room, until } from './update-room.mjs';

test('a version it never offered is refused, and nothing is asked for it', async () => {
  const r = room();
  released('5.93.0');
  await r.updates.look();
  for (const version of ['5.94.0', '', undefined, '__proto__', '../5.93.0']) assert.throws(() => r.updates.start(version), { status: 409 });
  assert.deepEqual(github.asked, ['/statement']);
});

test('a click gets the build, lets turns end, then asks for it and closes', async () => {
  const r = room();
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.sendMessage(r.t.id, { text: '@beta the task' });
  await sleep(5);
  released('5.93.0');
  await r.updates.look();
  r.updates.start('5.93.0');
  assert.equal(r.updates.shown?.state, 'getting');
  assert.equal(r.rt.running.finishing, false, 'agents go on while it downloads');
  assert.throws(() => r.updates.start('5.93.0'), { status: 409 });
  await until(() => r.updates.shown?.state === 'finishing');
  assert.equal(r.rt.running.finishing, true);
  assert.deepEqual(r.updates.touches().agents, [r.beta.id]);
  await sleep(30);
  assert.deepEqual(r.did, []);
  work.release();
  await until(() => r.did.length === 2);
  assert.deepEqual(r.did, [`start ${join(r.builds, readdirSync(r.builds)[0])}`, 'bye'], 'asked first, so a close that crashes ends in a start');
  assert.equal(r.updates.shown?.state, 'closing');
  assert.throws(() => r.updates.cancel(), { status: 409 });
});

test('it installs the version it showed, though a newer one came meanwhile', async () => {
  const r = room();
  released('5.93.0');
  await r.updates.look();
  released('5.94.0');
  await r.updates.look();
  r.updates.start('5.93.0');
  await until(() => r.did.length === 2);
  assert.match(r.did[0], /postbox-5\.93\.0-/);
});

test('cancel opens the inboxes again, and what waited is given once', async () => {
  const r = room();
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.sendMessage(r.t.id, { text: '@beta the task' });
  await sleep(5);
  released('5.93.0');
  await r.updates.look();
  r.updates.start('5.93.0');
  await until(() => r.updates.shown?.state === 'finishing');
  r.rt.sendMessage(r.t.id, { text: '@alpha waits' });
  const given = () => r.adapter.calls.filter((/** @type {any} */ c) => c.parts.some((/** @type {any} */ m) => m.text === '@alpha waits')).length;
  await sleep(20);
  assert.equal(given(), 0);
  r.updates.cancel();
  assert.equal(r.rt.running.finishing, false);
  await until(given);
  work.release();
  await sleep(50);
  assert.equal(given(), 1);
  assert.deepEqual(r.did, []);
  assert.deepEqual(r.updates.shown?.state, 'offered');
  r.updates.start('5.93.0');
  await until(() => r.did.length === 2);
});

test('cancel while it downloads ends that, and no turn was held', async () => {
  const r = room();
  released('5.93.0');
  await r.updates.look();
  let go = () => {};
  github.hold = new Promise((done) => (go = () => done()));
  r.updates.start('5.93.0');
  await until(() => github.asked.length === 2);
  r.updates.cancel();
  assert.equal(r.updates.shown?.state, 'offered');
  go();
  await sleep(50);
  assert.deepEqual(r.did, []);
  assert.equal(r.rt.running.finishing, false);
  assert.throws(() => r.updates.cancel(), { status: 409 });
});

test('a turn that outlasts the limit doesn’t hold the update', async () => {
  const r = room({ limitMs: 60 });
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.sendMessage(r.t.id, { text: '@beta the task' });
  await sleep(5);
  released('5.93.0');
  await r.updates.look();
  r.updates.start('5.93.0');
  await until(() => r.did.length === 2);
  work.release();
});

test('a download that fails or isn’t the package holds no turn, says why, and can be tried again', async () => {
  const r = room();
  released('5.93.0');
  await r.updates.look();
  const good = github.files;
  for (const [files, why] of /** @type {const} */ ([
    [{}, 'download'],
    [{ 'postbox-5.93.0-format5.tgz': Buffer.from('another') }, 'verify'],
  ])) {
    github.files = files;
    r.updates.start('5.93.0');
    await until(() => r.updates.shown?.state === 'failed');
    assert.deepEqual(r.updates.shown, { state: 'failed', version: '5.93.0', why, again: true });
    assert.equal(r.rt.running.finishing, false);
  }
  await r.updates.look();
  assert.equal(r.updates.shown?.state, 'failed', 'a look doesn’t hide it');
  github.files = good;
  r.updates.start('5.93.0');
  await until(() => r.did.length === 2);
});

test('a release that needs a newer Node, or can’t be unpacked, is said before any turn is held', async () => {
  for (const [bytes, why] of /** @type {const} */ ([
    [pack(build('5.93.0', { engines: { node: '>=99' } })), 'node'],
    [pack([...build(), { name: 'package/../a' }]), 'unpack'],
  ])) {
    const r = room();
    released('5.93.0', { bytes });
    await r.updates.look();
    r.updates.start('5.93.0');
    await until(() => r.updates.shown?.state === 'failed');
    assert.equal(/** @type {any} */ (r.updates.shown).why, why);
    assert.equal(r.rt.running.finishing, false);
  }
});

test('with its Node gone, as an upgrade of Node leaves it, Postbox stays up and says so', async () => {
  const node = join(tempDir('pb-node-'), 'node');
  writeFileSync(node, '');
  const r = room({ node });
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.sendMessage(r.t.id, { text: '@beta the task' });
  await sleep(5);
  released('5.93.0');
  await r.updates.look();
  r.updates.start('5.93.0');
  await until(() => r.updates.shown?.state === 'finishing');
  rmSync(node);
  work.release();
  await until(() => r.updates.shown?.state === 'failed');
  assert.deepEqual(r.updates.shown, { state: 'failed', version: '5.93.0', why: 'gone', again: true });
  assert.equal(r.rt.running.finishing, false, 'agents go on');
  assert.deepEqual(r.did, [], 'nothing was asked for, and it didn’t close');
  assert.deepEqual(readdirSync(r.builds), []);
  github.asked.length = 0;
  r.updates.start('5.93.0');
  await until(() => r.updates.shown?.state === 'failed');
  assert.deepEqual(github.asked, [], 'and a second try gets nothing first');
});

test('once `postbox --finish` was asked for, an update under way starts nothing, and none can begin', async () => {
  const r = room();
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.sendMessage(r.t.id, { text: '@beta the task' });
  await sleep(5);
  released('5.93.0');
  await r.updates.look();
  r.updates.start('5.93.0');
  await until(() => r.updates.shown?.state === 'finishing');
  r.updates.stop();
  assert.equal(r.updates.shown, null, 'the page offers nothing it would refuse');
  work.release();
  await sleep(50);
  assert.deepEqual(r.did, []);
  assert.equal(r.rt.running.finishing, true, 'the command’s own finish goes on');
  assert.throws(() => r.updates.start('5.93.0'), { status: 409 });
  assert.throws(() => r.updates.cancel(), { status: 409 });
});

test('asked to stop for good while it closes for an update, it takes back what it asked for', async () => {
  const r = room({ bye: () => new Promise(() => {}) });
  released('5.93.0');
  await r.updates.look();
  r.updates.start('5.93.0');
  await until(() => r.updates.shown?.state === 'closing');
  await until(() => r.did.length === 1);
  r.updates.stop();
  assert.equal(r.did[1], 'start null');
});

test('canceled while it unpacks and tried again at once, it gets there', async () => {
  const r = room();
  const files = Array.from({ length: 300 }, (_, i) => ({ name: `package/app/f${i}`, body: 'x' }));
  released('5.93.0', { bytes: pack([...build(), ...files]) });
  await r.updates.look();
  for (let i = 0; i < 3; i++) {
    r.updates.start('5.93.0');
    await until(() => existsSync(r.builds) && readdirSync(r.builds).some((n) => n.endsWith('.part')));
    r.updates.cancel();
  }
  r.updates.start('5.93.0');
  await until(() => r.did.length === 2);
  const [folder] = readdirSync(r.builds);
  assert.equal(readdirSync(join(r.builds, folder, 'app')).length, 300);
  await sleep(20);
  assert.deepEqual(readdirSync(r.builds), [folder], 'what was canceled left nothing');
});

test('canceled while agents finish, it leaves no build behind', async () => {
  const r = room();
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.sendMessage(r.t.id, { text: '@beta the task' });
  await sleep(5);
  released('5.93.0');
  await r.updates.look();
  r.updates.start('5.93.0');
  await until(() => r.updates.shown?.state === 'finishing');
  assert.equal(readdirSync(r.builds).length, 1);
  r.updates.cancel();
  await until(() => readdirSync(r.builds).length === 0);
  work.release();
});

test('a copy changed since the last look isn’t updated', async () => {
  let may = true;
  const r = room({ may: async () => may });
  released('5.93.0');
  await r.updates.look();
  may = false;
  r.updates.start('5.93.0');
  await until(() => r.updates.shown?.state === 'failed');
  assert.equal(/** @type {any} */ (r.updates.shown).why, 'changed');
  assert.deepEqual(r.did, []);
});

test('what it would stop: the jobs on this computer, not those on a host', () => {
  const r = room();
  r.rt.sessions.update(r.beta.id, {
    jobs: [
      { id: 'j1', state: 'running', label: 'npm test', turnId: 'x' },
      { id: 'j2', state: 'running', label: 'far away', turnId: 'x', host: 'h1' },
      { id: 'j3', state: 'done', label: 'over', turnId: 'x' },
    ],
  });
  assert.deepEqual(r.updates.touches(), { agents: [], jobs: [{ sessionId: r.beta.id, label: 'npm test' }] });
});
