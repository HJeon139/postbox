// Claude Code’s delivery of a review’s pictures (#2581), through its adapter: as image parts of the stream-json message
// on its held stdin, on a host as the one stream-json line of its stdin file, and written into a live process. Each
// recording is a real turn (tests/fixtures/claude-code/, tests/fixtures/delivery-routes/).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { MESSAGE_FILE } from '../shared/remote-protocol.mjs';
import { forbidden, remoteCtx, starts } from './claude-code-remote-fixture.mjs';
import { fakeCtx, fixture, lineSpawn } from './claude-stdin-fixture.mjs';
import { createFakeDaemon, fixtureLines } from './fake-daemon.mjs';
import { idleProcess, lines } from './live-admission-room.mjs';
import { until } from './live-process-room.mjs';
import { png } from './png.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A turn’s message that carries one review picture as parts, its file on disk. */
function withPicture() {
  const path = join(tempDir('pb-pictures-claude-'), 'chart.png');
  const bytes = png(40, 30);
  writeFileSync(path, bytes);
  const picture = {
    kind: 'review-picture',
    name: 'chart.png',
    file: 'chart.png',
    type: 'image/png',
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    path,
    itemId: 'it_viz',
    blockId: 'viz',
    handle: 'alpha',
    revision: 1,
  };
  return { kind: 'user', text: 'Review it.', pictures: { as: 'parts', given: [picture], left: [] } };
}

/** The image parts of a stream-json user line. @param {string} line */
const imagesOf = (line) => JSON.parse(line).message.content.filter((/** @type {any} */ p) => p.type === 'image');

test('Claude Code writes the turn’s pictures as image parts of its stream-json message', { timeout: 10_000 }, async () => {
  const { spawnImpl, run } = lineSpawn(fixture('block'));
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-pictures-work-'), spawnImpl });
  await adapter.deliver({}, withPicture(), fakeCtx());
  const [line] = run.stdin.split('\n');
  const [, caption, image] = JSON.parse(line).message.content;
  assert.deepEqual(caption, { type: 'text', text: 'Picture chart.png, of @alpha’s review “viz” (it_viz), revision 1:' }, 'each after its name');
  assert.equal(image.type, 'image');
  assert.equal(image.source.media_type, 'image/png');
});

test('on a host, Claude Code reads its pictures from its stdin file as one stream-json line', async () => {
  const d = createFakeDaemon({ lines: fixtureLines('block') });
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-pictures-host-'), ...forbidden() });
  await adapter.deliver({}, withPicture(), remoteCtx(d));
  const [start] = starts(d);
  assert.equal(start.argv[start.argv.indexOf('--input-format') + 1], 'stream-json');
  const file = start.files.find((/** @type {any} */ f) => f.name === MESSAGE_FILE).text;
  assert.equal(imagesOf(file.trimEnd()).length, 1);
});

test('a message written into a live Claude Code process carries its pictures as image parts', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  r.rt.turnService.run(r.se.id, withPicture());
  await until(() => lines(r.spawned[0]).length === 2, 'the message was written in');
  assert.equal(imagesOf(lines(r.spawned[0])[1]).length, 1);
  r.go();
});
