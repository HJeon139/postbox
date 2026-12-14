// #2230: a file a deleted conversation named stays while anything else names it (server/file-recount.mjs), since deleting it
// can’t be undone. Each test erases a conversation and opens the folder again, as a restart does.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { assetBlobs } from '../server/assets.mjs';
import { room } from './file-orphans-fixture.mjs';

test('#2230 bytes another conversation’s message attaches stay, under one upload or two', async (t) => {
  const r = await room(t);
  const one = await r.upload('attached in both');
  const [a, b] = [await r.upload('uploaded twice'), await r.upload('uploaded twice')];
  for (const [threadId, id] of /** @type {const} */ ([['c1', one.id], ['c2', one.id], ['c1', a.id], ['c2', b.id]])) r.attach(threadId, id); // biome-ignore format: pairs
  r.erase('c1');
  await r.restart();
  assert.ok(r.there(one.sha) && r.there(a.sha));
  r.erase('c2');
  await r.restart();
  assert.ok(!r.there(one.sha) && !r.there(a.sha), 'and go once neither names them');
});

test('#2230 a hash only an archived turn of another conversation holds keeps its file', async (t) => {
  const r = await room(t);
  const file = await r.upload('the agent changed this very file');
  r.attach('c1', file.id);
  r.work('c2', { kind: 'change', before: { exists: false }, after: { exists: true, sha256: file.sha } });
  const archive = await r.archive('c2');
  assert.ok(!JSON.stringify(r.store.state.work).includes(file.sha), 'the state no longer names it');
  r.erase('c1');
  await r.restart();
  assert.ok(r.there(file.sha) && r.there(archive));
});

test('#2230 while an archived turn can’t be read, nothing is deleted; once it can, the rest is', async (t) => {
  const r = await room(t);
  const file = await r.upload('attached');
  r.attach('c1', file.id);
  r.work('c2', { kind: 'command', output: { sha256: await r.put('output') } });
  const path = r.blobs.pathOf(await r.archive('c2'));
  const whole = await fs.readFile(path);
  writeFileSync(path, 'damaged');
  r.erase('c1');
  await r.restart();
  assert.ok(r.there(file.sha), 'what the damaged archive names isn’t known');
  assert.match(r.warnings.join('\n'), /didn’t finish clearing .*damaged/);
  writeFileSync(path, whole);
  await r.restart();
  assert.ok(!r.there(file.sha));
});

test('#2230 whatever still names a file keeps it: a queue, a wake, a path in a message, a host turn’s request', async (t) => {
  const r = await room(t);
  const files = {};
  for (const name of ['queued', 'inbox', 'schedule', 'path', 'typed path', 'escaped', 'kept request']) {
    files[name] = await r.upload(name);
    r.attach('c1', files[name].id);
  }
  const att = (name) => [{ kind: 'file', fileId: files[name].id }];
  r.store.emit('thread', { id: 'c2', members: [], queue: [{ text: 'next', attachments: att('queued') }] });
  r.store.emit('entry.add', { sessionId: 'se_2', entry: { id: 'in_1', at: 1, message: { attachments: att('inbox') } } });
  r.store.emit('schedule', { id: 'sc_1', text: `look at /api/files/${files.schedule.id}_` });
  r.say('c2', { text: `see ${r.blobs.pathOf(files.path.sha)} and ${r.blobs.typedPathOf(files['typed path'].sha, '.png')}` });
  r.say('c2', { text: `\f${files.escaped.sha}` });
  const request = await r.blobs.put(Buffer.from(JSON.stringify({ kind: 'user', attachments: att('kept request') })));
  r.store.emit('session', { id: 'se_2', threadId: 'c2', remoteTurn: { origin: { messageRef: { sha256: request.sha256, size: request.size } } } });
  r.erase('c1');
  await r.restart();
  for (const [name, f] of Object.entries(files)) assert.ok(r.there(f.sha), name);
});

test('#2230 a file nothing released stays, whatever names it: an upload never sent, and what an earlier erase left', async (t) => {
  const r = await room(t);
  const unsent = await r.upload('never sent');
  const left = await r.put('left by a conversation erased before this version');
  const named = await r.upload('attached');
  r.attach('c1', named.id);
  r.say('c1', { text: `the hashes ${unsent.sha} and ${left}, in someone’s words` });
  r.erase('c1');
  await r.restart();
  assert.deepEqual([r.there(unsent.sha), r.there(left), r.there(named.sha)], [true, true, false]);
});

test('#2230 a log that ever lost a record, or rejected one, clears nothing, after a snapshot too', async (t) => {
  for (const damage of ['lost', 'rejected']) {
    const r = await room(t);
    const file = await r.upload('in both');
    r.attach('c1', file.id);
    await r.store.flush();
    if (damage === 'lost') r.attach('c2', file.id);
    else assert.throws(() => r.store.emit('asset.erase', null));
    await r.store.flush();
    r.erase('c1');
    await r.store.close();
    if (damage === 'lost') {
      const [segment] = (await fs.readdir(r.dir)).filter((n) => /^events-/.test(n));
      const lines = (await fs.readFile(join(r.dir, segment), 'utf8')).split('\n');
      const kept = lines.filter((l) => !(l.includes('"threadId":"c2"') && l.includes(file.id)));
      assert.equal(kept.length, lines.length - 1);
      writeFileSync(join(r.dir, segment), kept.join('\n'));
    }
    await r.restart();
    await r.store.snapshot();
    await r.restart();
    assert.equal(r.store.lost ?? r.store.rejected, null, 'the log no longer says so');
    assert.ok(r.there(file.sha), damage);
    assert.match(r.warnings.at(-1), /clears no worktrees or files .*lost a record/);
  }
});

test('#2230 an upload never sent keeps its file however old it is, when an erased conversation had the same bytes', async (t) => {
  const r = await room(t);
  const [sent, unsent] = [await r.upload('the same bytes'), await r.upload('the same bytes')];
  r.attach('c1', sent.id);
  r.erase('c1');
  await r.restart();
  assert.ok(r.there(unsent.sha));
  r.attach('c2', unsent.id);
  r.erase('c2');
  await r.restart();
  assert.ok(!r.there(unsent.sha), 'and goes once it was sent and erased too');
});

test('#2230 a file named only in a file Postbox keeps stays: an app’s data, an asset, a review, an agent’s memory', async (t) => {
  for (const where of ['app', 'asset', 'reviews/c2/it_r.texts/1', 'reviews/c2/it_r.jsonl', 'memory/pe_1/notes.md']) {
    const r = await room(t);
    const file = await r.upload('an image');
    r.attach('c1', file.id);
    const text = `${'x'.repeat((1 << 20) - 60)}![the plan](/api/files/${file.id}) ${file.sha}`; // across a chunk’s end
    if (where === 'app') {
      const data = await r.put(text);
      r.store.emit('app', { id: 'ap_2', threadId: 'c2', current: 1, versions: [{ files: [{ name: 'd.md', sha256: data, size: 1 }] }] });
    } else if (where === 'asset') {
      const { sha256, size } = await assetBlobs(r.dir).put(Buffer.from(text));
      r.store.emit('asset', { id: 'as_1', room: 'c2', name: 'a.md', created: 1 });
      r.store.emit('asset.version', { id: 'as_1', version: { v: 1, sha256, size, type: 'text/markdown', isText: true, author: 'a', at: 1, base: 0 } });
    } else {
      await fs.mkdir(join(r.dir, where, '..'), { recursive: true });
      await fs.writeFile(join(r.dir, where), text);
    }
    r.erase('c1');
    await r.restart();
    assert.ok(r.there(file.sha), where);
  }
});

test('#2230 a live app’s data file that’s gone names nothing, and one that can’t be read stops the pass', async (t) => {
  const r = await room(t);
  const [first, second] = [await r.upload('first'), await r.upload('second')];
  const data = await r.put('{}');
  r.attach('c1', first.id);
  const files = [data, 'a'.repeat(64)].map((sha256, i) => ({ name: `${i}.json`, sha256, size: 2 }));
  r.store.emit('app', { id: 'ap_2', threadId: 'c2', current: 1, versions: [{ files }] });
  r.erase('c1');
  await r.restart();
  assert.ok(!r.there(first.sha), 'the one that’s gone holds up nothing');
  writeFileSync(r.blobs.pathOf(data), 'damaged');
  r.attach('c2', second.id);
  r.erase('c2');
  r.store.emit('app', { id: 'ap_3', threadId: 'c3', current: 1, versions: [{ files }] });
  await r.restart();
  assert.ok(r.there(second.sha));
  assert.match(r.warnings.join('\n'), /didn’t finish clearing .*damaged/);
});

test('#2230 a link in an agent’s memory stops the pass: what it leads to isn’t read', async (t) => {
  for (const at of ['memory/pe_1', 'memory/pe_1/MEMORY.md']) {
    const r = await room(t);
    const file = await r.upload('attached');
    r.attach('c1', file.id);
    await fs.mkdir(join(r.dir, at, '..'), { recursive: true });
    await fs.symlink(join(r.dir, 'elsewhere'), join(r.dir, at));
    r.erase('c1');
    await r.restart();
    assert.ok(r.there(file.sha), at);
    assert.match(r.warnings.join('\n'), /is a link, which Postbox doesn’t follow/);
  }
});
