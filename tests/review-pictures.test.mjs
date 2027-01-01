// A review’s pictures reach the agents asked to review it (#2581): with the turn that asks them, once a revision, as
// images on a backend that takes them with the message and as files to open on one that doesn’t, and on a host too.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inputArgs, STREAM_INPUT_ARGS, userLine } from '../server/adapters/claude-stdin.mjs';
import { codexInput } from '../server/adapters/codex-input.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { pictureParts } from '../server/adapters/turn-pictures.mjs';
import { carryAttachments } from '../server/remote/attachments.mjs';
import { turnPictures } from '../server/review-pictures.mjs';
import { REMOTE_LIMITS } from '../shared/remote-protocol.mjs';
import * as arrange from './arrange.mjs';
import { room } from './review-pictures-room.mjs';

test('the turn that asks a required reviewer carries the review’s picture, and its prompt names it, with no file for a part', async () => {
  const f = await room();
  const { message, ctx } = f.asked();
  assert.deepEqual(
    message.pictures.given.map((p) => p.name),
    ['chart.png'],
  );
  assert.equal(message.pictures.as, 'parts');
  const prompt = formatMessage(message, ctx.pathOf);
  assert.match(prompt, /come with this message/);
  assert.ok(prompt.includes(`chart.png, of @alpha’s review “viz”`));
  assert.ok(!prompt.includes(message.pictures.given[0].path), 'a part gets no file, so no path');
});

test('Claude Code gets the picture as an image part of its stream-json message, on a host too', async () => {
  const f = await room();
  const { message } = f.asked();
  const line = JSON.parse(userLine('Review it.', { pictures: pictureParts(message) }));
  const images = line.message.content.filter((p) => p.type === 'image');
  assert.equal(images.length, 1);
  assert.equal(images[0].source.media_type, 'image/png');
  assert.ok(images[0].source.data.length > 0);
  assert.deepEqual(inputArgs({ turn: 't1' }, message), STREAM_INPUT_ARGS, 'a host turn with pictures reads stream-json');
  assert.deepEqual(inputArgs({ turn: 't1' }, {}), [], 'and plain text without');
});

test('Codex gets the picture as a localImage input of the turn', async () => {
  const f = await room(undefined, { promptImages: 'paths' });
  const { message, ctx } = f.asked();
  const input = codexInput('Review it.', message, ctx.pathOf);
  assert.deepEqual(input.at(-1), { type: 'localImage', path: message.pictures.given[0].path });
  assert.match(input.at(-1).path, /\.png$/, 'at a path its extension names');
});

test('a backend that takes no picture with the message is told to open each file, and may read it', async () => {
  const f = await room(undefined, {});
  const { message, ctx } = f.asked();
  assert.equal(message.pictures.as, 'files');
  assert.deepEqual(pictureParts(message), []);
  assert.match(formatMessage(message, ctx.pathOf), /open each with your file tool/);
  assert.ok(ctx.readFiles.includes(message.pictures.given[0].path));
});

test('a host turn carries the pictures it opens to its folder, named by their type', async () => {
  const f = await room(undefined, { promptImages: 'paths' });
  const { message, ctx } = f.asked();
  const carried = await carryAttachments(message, ctx.pathOf);
  assert.deepEqual(
    carried.map((c) => c.name),
    ['1-chart.png'],
  );
  assert.equal(carried[0].of, message.pictures.given[0]);
});

test('a revision’s pictures go to a reviewer once, and a new revision’s are named as given before when unchanged', async () => {
  const f = await room();
  assert.equal(f.asked().message.pictures.given.length, 1);
  await f.during('beta');
  assert.equal(f.turnsOf('beta').at(-1).message.pictures, undefined, 'not again for the same revision');
  assert.deepEqual(
    f.rt.s.sessions[f.sb.id].reviewPictures[f.item().id],
    { revision: 1, scope: 'mock@', names: ['chart.png'], shas: { 'chart.png': f.item().files[0].sha256 } },
    'kept on the session, of the conversation of its backend and host, with each picture’s hash',
  );
  const updated = await f.during('alpha', (c) => f.mcp(c, f.sa, 'update_block', { block: f.block('![chart.png](figs/chart.png) revised') }));
  assert.equal(updated.result.isError, false, updated.result.content[0].text);
  await f.during('beta');
  const carried = f.turnsOf('beta').filter((g) => g.message.pictures);
  assert.deepEqual(
    carried.map((g) => g.message.pictures.given.map((p) => p.revision)),
    [[1], []],
    'revision 2’s unchanged picture isn’t sent again',
  );
  assert.deepEqual(
    carried.at(-1).message.pictures.taken[0].earlier.map((/** @type {any} */ e) => [e.name, e.revision]),
    [['chart.png', 1]],
  );
});

test('a host turn sends pictures that go as parts of its message once, in the message, not also to its folder', async () => {
  const f = await room();
  const { message, ctx } = f.asked();
  assert.equal(pictureParts(message).filter((p) => p.type === 'image').length, 1);
  assert.deepEqual(await carryAttachments(message, ctx.pathOf), []);
});

test('on a host, pictures that go in the message leave room in its stdin file for the prompt', async () => {
  const f = await room();
  const due = (text) => {
    arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
    const message = { kind: 'user', text };
    return turnPictures(f.rt, f.rt.s.sessions[f.sb.id], { threadId: f.t.id }, message, { pathOf: () => null, remote: true, as: 'parts' });
  };
  assert.deepEqual(
    (await due('Review it.')).given.map((p) => p.name),
    ['chart.png'],
  );
  const full = await due('x'.repeat(REMOTE_LIMITS.fileBytes - 32 * 1024));
  assert.deepEqual(full.given, [], 'a prompt near the file’s limit leaves no room');
  assert.deepEqual(
    full.left.map((l) => l.name),
    ['chart.png'],
  );
});
