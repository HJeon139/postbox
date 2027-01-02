// What the button beside the version offers (server/update/updates.mjs; designs/architecture/live-update.md, “Looking for
// a release”).

import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { publicStatus } from '../../server/public-state.mjs';
import { build, pack } from '../tar-fixture.mjs';
import { github, released, room, source, until } from './update-room.mjs';

test('a newer signed release is offered, and the page’s status says so', async () => {
  const r = room();
  let told = 0;
  r.store.onStatus(() => told++);
  released('5.93.0');
  await r.updates.look();
  assert.deepEqual(r.updates.shown, { state: 'offered', version: '5.93.0', major: false, oneWay: false });
  assert.equal(told, 1);
  await r.updates.look();
  assert.equal(told, 1, 'the same answer says nothing again');
  assert.deepEqual(/** @type {any} */ (publicStatus(r.store.status, { running: r.rt.running, updates: r.updates })).update, r.updates.shown);
});

test('a major version and a raised data format are said', async () => {
  const r = room();
  released('6.0.0', { format: 6 });
  await r.updates.look();
  assert.deepEqual(r.updates.shown, { state: 'offered', version: '6.0.0', major: true, oneWay: true });
});

test('the same version, an older one, none and no network show nothing', async () => {
  const r = room();
  for (const version of ['5.92.0', '5.91.9', '4.99.0']) {
    released(version);
    await r.updates.look();
    assert.equal(r.updates.shown, null, version);
  }
  github.statement = null;
  await r.updates.look();
  assert.equal(r.updates.shown, null);
});

test('one offered stays while GitHub can’t be reached, and goes once it’s taken back', async () => {
  const r = room();
  released('5.93.0');
  await r.updates.look();
  const was = source.statement;
  source.statement = 'http://127.0.0.1:1/statement';
  await r.updates.look().finally(() => {
    source.statement = was;
  });
  assert.equal(r.updates.shown?.state, 'offered');
  released('5.92.0');
  await r.updates.look();
  assert.equal(r.updates.shown, null);
});

test('a release that can’t be verified is said, unless it’s no newer by its own word', async () => {
  const r = room();
  released('5.93.0', { fields: { 14: 'refs/heads/other' } });
  await r.updates.look();
  assert.deepEqual(r.updates.shown, { state: 'unverified' });
  released('5.92.0', { fields: { 14: 'refs/heads/other' } });
  await r.updates.look();
  assert.equal(r.updates.shown, null);
  github.statement = 'not a statement';
  await r.updates.look();
  assert.deepEqual(r.updates.shown, { state: 'unverified' });
  assert.throws(() => r.updates.start('5.93.0'), { status: 409 });
});

test('a version that didn’t start says why and can be tried again, and the next one is offered', async () => {
  const why = 'It exited while it was starting.';
  const r = room({ failed: { version: '5.93.0', why } });
  assert.deepEqual(r.updates.shown, { state: 'failed', version: '5.93.0', why: 'start', said: why, again: false });
  released('5.93.0');
  await r.updates.look();
  assert.deepEqual(r.updates.shown, { state: 'failed', version: '5.93.0', why: 'start', said: why, again: true });
  // Tried again and canceled, it’s offered as any other is.
  r.updates.start('5.93.0');
  r.updates.cancel();
  await r.updates.look();
  assert.equal(/** @type {any} */ (r.updates.shown)?.version, '5.93.0');
  released('5.94.0');
  await r.updates.look();
  assert.deepEqual(r.updates.shown, { state: 'offered', version: '5.94.0', major: false, oneWay: false });
});

test('a copy that can’t be updated now asks nothing, and shows nothing', async () => {
  let may = true;
  const r = room({ may: async () => may });
  released('5.93.0');
  await r.updates.look();
  assert.equal(r.updates.shown?.state, 'offered');
  may = false;
  github.asked = [];
  await r.updates.look();
  assert.equal(r.updates.shown, null);
  assert.deepEqual(github.asked, []);
});

test('a version signed again is installed as it was signed last', async () => {
  const r = room();
  released('5.93.0');
  await r.updates.look();
  released('5.93.0', { bytes: pack([...build('5.93.0'), { name: 'package/again' }]) });
  await r.updates.look();
  r.updates.start('5.93.0');
  await until(() => r.did.length === 2);
  assert.ok(existsSync(join(r.builds, readdirSync(r.builds)[0], 'again')));
});

test('nothing is in the builds folder after a look', async () => {
  const r = room();
  released('5.93.0');
  await r.updates.look();
  assert.equal(existsSync(r.builds), false);
});
