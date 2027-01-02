// Starting another build, and going back when it doesn’t start (server/update/starter.mjs;
// designs/architecture/live-update.md, “Going back by itself”), with stand-in builds.

import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { asked, OLD_RAN, settle, until, updateSetup } from './update-stand-in.mjs';

test('the new build takes over, on everything the old one wrote, and runs at the next start too', async () => {
  const s = asked();
  const first = s.start({ fresh: true });
  await s.said('5.2.0 goes');
  assert.deepEqual(await first.stop(), { code: 0, signal: null });
  assert.deepEqual(
    s.lines(),
    ['5.1.0 starts fresh', '5.1.0 has the folder', '5.1.0 goes', '5.2.0 starts', '5.2.0 has the folder', '5.2.0 goes'],
    '--fresh isn’t passed on, or it would empty the store',
  );
  assert.deepEqual(s.events(), [...OLD_RAN, 'loaded by 5.2.0', 'sent to 5.2.0']);
  assert.deepEqual(s.copies(), []);
  s.clear();
  const second = s.start();
  await s.said('5.2.0 goes');
  await second.stop();
  assert.equal(s.lines()[0], '5.2.0 starts');
});

for (const [does, o, why] of /** @type {const} */ ([
  ['exits', {}, '5.1.0 hears that 5.2.0 failed: It stopped while it was starting.'],
  ['hangs', { readyMs: 1500 }, '5.1.0 hears that 5.2.0 failed: It wasn’t ready in time.'],
]))
  test(`a new build that ${does} leaves the old one running, on its own files as they were`, async () => {
    const s = asked(does);
    const first = s.start(o);
    await s.said(`5.2.0 ${does === 'hangs' ? 'hangs' : 'starts'}`);
    s.build(s.root, '5.1.0');
    await s.said(why);
    await s.said('5.1.0 goes');
    await first.stop();
    assert.deepEqual(s.events().slice(0, 4), [...OLD_RAN, 'loaded by 5.1.0'], 'nothing the new build wrote is left');
    assert.equal(s.has('new-in-5.2.0'), false);
    assert.deepEqual(s.copies(), []);
    settle(s);
    const second = s.start();
    await s.said('5.1.0 goes');
    await second.stop();
    assert.equal(s.lines()[0], '5.1.0 starts', 'the next start runs it too');
  });

// Each row of the table in “Going back by itself”: the starter is killed right after the step, and started again.
for (const [step, runs, kept] of /** @type {[string, string, string[]][]} */ ([
  ['copied', '5.1.0', []],
  ['named', '5.1.0', []],
  ['ready', '5.1.0', []],
  ['recorded', '5.1.0', []],
  ['let go', '5.2.0', ['loaded by 5.2.0']],
  ['go', '5.2.0', ['loaded by 5.2.0', 'sent to 5.2.0']],
  ['forgotten', '5.2.0', ['loaded by 5.2.0', 'sent to 5.2.0']],
]))
  test(`stopped right after “${step}”, the next start runs ${runs} on the right files`, async () => {
    const s = asked();
    const first = s.start({ killAfter: step });
    assert.equal((await first.ended).signal, 'SIGKILL');
    if (!['copied', 'named'].includes(step)) await s.said('5.2.0 lost its starter');
    settle(s);
    const second = s.start();
    await s.said(`${runs} goes`);
    await second.stop();
    assert.equal(s.lines()[0], `${runs} starts`);
    assert.deepEqual(s.events(), [...OLD_RAN, ...kept, `loaded by ${runs}`, `sent to ${runs}`]);
    assert.deepEqual(s.copies(), []);
  });

for (const step of ['put back', 'recorded the old', 'let go of the old'])
  test(`going back is finished at the next start when it’s stopped right after “${step}”`, async () => {
    const s = asked('exits');
    const first = s.start({ killAfter: step });
    assert.equal((await first.ended).signal, 'SIGKILL');
    settle(s);
    const second = s.start();
    await s.said('5.1.0 goes');
    await second.stop();
    assert.deepEqual(s.events(), [...OLD_RAN, 'loaded by 5.1.0', 'sent to 5.1.0']);
    assert.deepEqual(s.copies(), []);
  });

test('when neither build starts, Postbox stops with the old one’s exit code and its files as they were', async () => {
  const s = asked('exits');
  const first = s.start({ killAfter: 'let go of the old' });
  await first.ended;
  s.build(s.root, '5.1.0', { does: 'exits' });
  assert.deepEqual(await s.start().ended, { code: 3, signal: null });
  assert.deepEqual(s.events(), [...OLD_RAN, 'loaded by 5.1.0']);
});

test('the old build stays when its files can’t be copied', async () => {
  const s = asked();
  chmodSync(join(s.data, 'events-1.jsonl'), 0o200); // it can be added to, and not read
  const first = s.start();
  await s.said('5.1.0 goes');
  s.build(s.root, '5.1.0');
  await until(s, '5.1.0 hears that 5.2.0 failed: Postbox couldn’t copy');
  await first.stop();
  chmodSync(join(s.data, 'events-1.jsonl'), 0o600);
  assert.ok(!s.lines().includes('5.2.0 starts'));
  assert.deepEqual(s.copies(), []);
});

test('a build from anywhere but the builds folder isn’t started', async () => {
  const s = updateSetup();
  const elsewhere = s.build(join(s.home, 'elsewhere'), '5.2.0');
  s.build(s.root, '5.1.0', { next: elsewhere });
  const first = s.start();
  await s.said('5.1.0 goes');
  s.build(s.root, '5.1.0');
  await until(s, '5.1.0 hears that');
  await first.stop();
  assert.ok(!s.lines().includes('5.2.0 starts'));
});

test('a build that takes its request back stops Postbox, with no other build started', async () => {
  const s = updateSetup();
  s.build(s.next, '5.2.0');
  s.build(s.root, '5.1.0', { next: s.next, does: 'takes it back' });
  assert.deepEqual(await s.start().ended, { code: 0, signal: null });
  assert.ok(!s.lines().includes('5.2.0 starts'));
  assert.deepEqual(s.copies(), []);
});
