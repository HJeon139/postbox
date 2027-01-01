// #2896: a message with a picture the person attached, sent while the agent’s Claude Code process outlives its turn. Like
// any attached file’s, its Read rule is an argument a running process can’t be given (server/live-admit.mjs), so it
// waits for the exit, and the process it then starts gets the picture itself.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Blobs } from '../server/blobs.mjs';
import * as arrange from './arrange.mjs';
import { idleProcess, lines } from './live-admission-room.mjs';
import { sleep, until } from './live-process-room.mjs';
import { png } from './png.mjs';
import { tempDir } from './temp-dirs.mjs';

test('#2896 a message with an attached picture waits for the live process to exit, then goes with its picture', { timeout: 15_000 }, async () => {
  const { rt, store, se, spawned, go } = await idleProcess();
  arrange.withBlobs(rt, new Blobs(tempDir('pb-live-attached-')));
  const bytes = png(40, 30);
  const { sha256 } = await rt.blobs.put(bytes);
  store.emit('file', { id: 'f1', name: 'mock.png', type: 'image/png', size: bytes.length, sha256 });
  rt.turnService.run(se.id, { kind: 'user', text: 'What is this?', attachments: [{ kind: 'file', fileId: 'f1', name: 'mock.png', type: 'image/png' }] });
  await sleep(30);
  assert.equal(lines(spawned[0]).length, 1, 'nothing more was written into the running process');
  go();
  await until(() => spawned.length === 2 && lines(spawned[1]).length > 0, 'it started a process of its own at the exit');
  const { content } = JSON.parse(lines(spawned[1])[0]).message;
  const picture = content.find((/** @type {any} */ p) => p.type === 'image');
  assert.equal(picture?.source.data, bytes.toString('base64'));
});
