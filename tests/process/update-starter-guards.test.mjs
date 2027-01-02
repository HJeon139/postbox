// What the starter refuses, and what it does when something around an update goes wrong (server/update/starter.mjs;
// designs/architecture/live-update.md, “The starter” and “Going back by itself”), with stand-in builds.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { asked, OLD_RAN, settle, until, updated, updateSetup } from './update-stand-in.mjs';

test('a folder another Postbox took meanwhile is left alone', async () => {
  const s = asked();
  const first = s.start({ killAfter: 'named' });
  await first.ended;
  const files = s.files().filter((n) => n !== 'postbox.starter.lock'); // the killed starter’s, which the next one takes over
  writeFileSync(join(s.data, 'postbox.lock'), String(process.pid));
  settle(s);
  assert.equal((await s.start().ended).code, 1);
  assert.match(s.errors.join(''), /Another Postbox \(process \d+\) is using/);
  assert.deepEqual(s.files(), files);
  assert.deepEqual(s.lines(), ['']);
});

test('a second start during an update is refused, so it can’t take messages that going back would erase', async () => {
  const s = asked('hangs');
  const first = s.start();
  await s.said('5.2.0 hangs');
  const lines = s.lines();
  assert.equal((await s.start().ended).code, 1);
  assert.match(s.errors.join(''), /Another Postbox \(process \d+\) is using/);
  assert.deepEqual(s.lines(), lines, 'it started nothing');
  await first.stop();
});

test('a second starter is refused even between two builds, when nothing holds the folder itself', async () => {
  const s = updateSetup();
  s.build(s.root, '5.1.0');
  writeFileSync(join(s.data, 'postbox.starter.lock'), String(process.pid));
  assert.equal((await s.start().ended).code, 1);
  assert.match(s.errors.join(''), /Another Postbox \(process \d+\) is using/);
  assert.deepEqual(s.lines(), ['']);
});

test('a version installed after an update was stopped is the one that runs, on the files put back', async () => {
  const s = asked();
  await updated(s);
  const third = s.build(join(s.builds, 'postbox-5.3.0'), '5.3.0', { does: 'hangs' });
  s.build(s.next, '5.2.0', { next: third });
  s.clear();
  const second = s.start();
  await s.said('5.3.0 hangs');
  await second.stop();
  s.build(s.root, '5.4.0');
  s.clear();
  const last = s.start();
  await s.said('5.4.0 goes');
  await last.stop();
  assert.ok(!s.events().includes('loaded by 5.3.0'));
});

test('settling an update another installed copy began leaves this copy’s own record alone', async () => {
  const s = asked();
  await updated(s);
  const other = s.build(join(s.home, 'other'), '5.0.0', { next: s.build(join(s.builds, 'postbox-5.3.0'), '5.3.0', { does: 'hangs' }) });
  const second = s.start({ root: other });
  await s.said('5.3.0 hangs');
  await second.stop();
  s.clear();
  const last = s.start();
  await s.said('5.2.0 goes');
  await last.stop();
  assert.equal(s.lines()[0], '5.2.0 starts');
});

test('settling an update another installed copy began leaves alone a record that names the same build', async () => {
  const s = asked();
  await updated(s);
  const other = s.build(join(s.home, 'other'), '5.0.0', { next: s.next });
  s.build(s.next, '5.2.0', { does: 'hangs' });
  s.clear();
  const second = s.start({ root: other });
  await s.said('5.2.0 hangs');
  second.child.kill('SIGKILL');
  await s.said('5.2.0 lost its starter');
  s.build(s.next, '5.2.0');
  s.clear();
  const last = s.start();
  await s.said('5.2.0 goes');
  await last.stop();
  assert.equal(s.lines()[0], '5.2.0 starts');
});

for (const [then, runs] of [
  ['the build before it runs', '5.2.0'],
  ['a version installed since runs', '5.4.0'],
])
  test(`when an update from an updated build is stopped once it’s recorded, ${then}, and at the start after it too`, async () => {
    const s = asked();
    await updated(s);
    s.build(s.next, '5.2.0', { next: s.build(join(s.builds, 'postbox-5.3.0'), '5.3.0') });
    await s.start({ killAfter: 'recorded' }).ended;
    await s.said('5.3.0 lost its starter');
    s.build(s.next, '5.2.0');
    if (runs === '5.4.0') s.build(s.root, '5.4.0');
    for (let i = 0; i < 2; i++) {
      s.clear();
      const again = s.start();
      await s.said(`${runs} goes`);
      await again.stop();
      assert.equal(s.lines()[0], `${runs} starts`);
    }
  });

test('a lock a dead Postbox left, whose process number the starter now has, doesn’t stop the start', async () => {
  const s = updateSetup();
  s.build(s.root, '5.1.0');
  const first = s.start();
  writeFileSync(join(s.data, 'postbox.lock'), String(first.child.pid));
  await s.said('5.1.0 goes');
  await first.stop();
});

test('a folder in use is said as that alone, with no advice to leave the build an update brought', async () => {
  const s = asked();
  await updated(s);
  writeFileSync(join(s.data, 'postbox.lock'), String(process.pid));
  assert.equal((await s.start().ended).code, 1);
  assert.match(s.errors.join(''), /Another Postbox/);
  assert.doesNotMatch(s.errors.join(''), /didn’t start/);
});

test('a closed terminal stops both, and leaves no lock', async () => {
  const s = updateSetup();
  s.build(s.root, '5.1.0');
  const first = s.start();
  await s.said('5.1.0 goes');
  first.child.kill('SIGHUP');
  assert.equal((await first.ended).signal, null);
  assert.equal(s.has('postbox.starter.lock'), false);
});

test('a start right after a stop waits for the old starter to be gone', async () => {
  const s = updateSetup();
  s.build(s.root, '5.1.0');
  const held = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 400)'], { timeout: 10_000 });
  writeFileSync(join(s.data, 'postbox.starter.lock'), String(held.pid));
  const first = s.start();
  await s.said('5.1.0 goes');
  await first.stop();
});

test('a build whose starter died while it loaded ends before it opens the folder', async () => {
  const s = asked('loads slowly');
  const first = s.start();
  await s.said('5.2.0 starts');
  first.child.kill('SIGKILL');
  await first.ended;
  settle(s);
  const second = s.start();
  await s.said('5.1.0 goes');
  await new Promise((r) => setTimeout(r, 1500));
  await second.stop();
  assert.ok(!s.lines().includes('5.2.0 has the folder'), s.lines().join('\n'));
  assert.deepEqual(s.events(), [...OLD_RAN, 'loaded by 5.1.0', 'sent to 5.1.0']);
});

test('a second update goes back to the build the first one brought, and the installed copy stays as it was', async () => {
  const s = asked();
  const third = s.build(join(s.builds, 'postbox-5.3.0'), '5.3.0', { does: 'exits' });
  s.build(s.next, '5.2.0', { next: third });
  const first = s.start();
  await s.said('5.3.0 starts');
  s.build(s.next, '5.2.0');
  await s.said('5.2.0 hears that 5.3.0 failed: It stopped while it was starting.');
  await first.stop();
  s.clear();
  const second = s.start();
  await s.said('5.2.0 goes');
  await second.stop();
  assert.equal(s.lines()[0], '5.2.0 starts');
});

test('going back needs no write in the builds folder when its record already names the old build', async () => {
  const s = asked();
  const third = s.build(join(s.builds, 'postbox-5.3.0'), '5.3.0');
  s.build(s.next, '5.2.0');
  const first = s.start();
  await s.said('5.2.0 goes');
  await first.stop();
  s.build(s.next, '5.2.0', { next: third });
  s.clear();
  chmodSync(s.builds, 0o500);
  const second = s.start();
  await s.said('5.3.0 starts');
  s.build(s.next, '5.2.0');
  await until(s, '5.2.0 hears that 5.3.0 failed: Postbox couldn’t record it');
  await second.stop();
  chmodSync(s.builds, 0o700);
  assert.deepEqual(s.copies(), []);
});

test('a build that says anything while it loads gets its time again', async () => {
  const s = asked('takes its time');
  const first = s.start({ readyMs: 900 });
  await s.said('5.2.0 goes');
  await first.stop();
});

test('a build with no version, or asked for by a build that closed badly, isn’t started, and the old one runs on', async () => {
  for (const [spoil, why] of /** @type {[(s: ReturnType<typeof updateSetup>) => void, string][]} */ ([
    [(s) => rmSync(join(s.next, 'package.json')), '5.1.0 hears that  failed: It isn’t a build Postbox can run'],
    [(s) => writeFileSync(join(s.next, 'package.json'), '{"ver'), '5.1.0 hears that  failed: It isn’t a build Postbox can run'],
    [(s) => s.build(s.root, '5.1.0', { next: s.next, does: 'closes badly' }), '5.1.0 hears that 5.2.0 failed: Postbox couldn’t close first.'],
  ])) {
    const s = asked();
    spoil(s);
    const first = s.start();
    await s.said('5.1.0 goes');
    s.build(s.root, '5.1.0');
    await until(s, why);
    await first.stop();
    assert.ok(!s.lines().includes('5.2.0 starts'));
  }
});

test('builds in a folder others can write to aren’t run: the installed copy is, and the terminal says why', async () => {
  const s = asked();
  const first = s.start();
  await s.said('5.2.0 goes');
  await first.stop();
  chmodSync(s.builds, 0o777);
  s.clear();
  const second = s.start(); // the installed copy asks for the build again, too
  await s.said('5.1.0 goes');
  s.build(s.root, '5.1.0');
  await until(s, '5.1.0 hears that  failed');
  await second.stop();
  assert.ok(!s.lines().includes('5.2.0 starts'));
  assert.match(s.errors.join(''), /other accounts can write to/);
});

test('a changed installed copy that can’t read the folder’s format leaves the build that can running', async () => {
  const s = asked();
  const first = s.start();
  await s.said('5.2.0 goes');
  await first.stop();
  s.build(s.root, '5.1.1');
  s.clear();
  writeFileSync(join(s.data, 'format.json'), JSON.stringify({ format: 99, version: '5.2.0' }));
  const second = s.start();
  await s.said('5.2.0 goes');
  await second.stop();
  assert.equal(s.lines()[0], '5.2.0 starts');
  assert.match(s.errors.join(''), /runs 5\.2\.0.*can’t open/);
});

test('when the build an update brought stops starting later, the terminal says which it is and how to leave it', async () => {
  const s = asked();
  const first = s.start();
  await s.said('5.2.0 goes');
  await first.stop();
  s.build(s.next, '5.2.0', { does: 'exits' });
  assert.equal((await s.start().ended).code, 3);
  assert.match(s.errors.join(''), /5\.2\.0.*didn’t start.*delete .*\.json/s);
});

test('an agent’s process can’t ask the starter for a build, and only the build itself can', async () => {
  const s = updateSetup();
  const wanted = s.build(s.next, '5.2.0');
  const smuggled = s.build(join(s.builds, 'postbox-6.6.6'), '6.6.6');
  s.build(s.root, '5.1.0', { next: wanted, nested: smuggled });
  const first = s.start();
  await s.said('5.2.0 goes');
  await first.stop();
  assert.ok(!s.lines().includes('6.6.6 starts'));
});

test('a build whose starter is killed closes', async () => {
  const s = updateSetup();
  s.build(s.root, '5.1.0');
  const first = s.start();
  await s.said('5.1.0 goes');
  first.child.kill('SIGKILL');
  await s.said('5.1.0 lost its starter');
});

test('Ctrl-C while the new build starts stops Postbox, and the next start runs the old one on its own files', async () => {
  const s = asked('hangs');
  const first = s.start();
  await s.said('5.2.0 hangs');
  assert.equal((await first.stop()).signal, null);
  assert.equal(s.lines().at(-1), '5.2.0 hangs', 'no build is started after Ctrl-C');
  settle(s);
  const second = s.start();
  await s.said('5.1.0 goes');
  await second.stop();
  assert.deepEqual(s.events(), [...OLD_RAN, 'loaded by 5.1.0', 'sent to 5.1.0']);
});
