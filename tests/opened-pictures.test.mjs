// The pictures an agent made and opened in its turn go on its reply (server/opened-pictures.mjs): the person sees them
// there, and the agents the reply wakes get them as pictures.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messageParts } from '../server/adapters/attached-pictures.mjs';
import { createStreamMapper } from '../server/adapters/claude-stream.mjs';
import { OPENED_PICTURES, REVIEW_PICTURES } from '../shared/limits.mjs';
import { makes, opens, replyOf } from './opened-pictures-room.mjs';
import { png } from './png.mjs';
import { sized } from './review-pictures-room.mjs';

test('a picture the agent made and opened is on its reply, as an upload the page shows', async () => {
  const bytes = png(60, 40);
  const { f, reply } = await replyOf(async (f, ctx, file) => {
    makes(ctx, 'page.png');
    await opens(f, ctx, file('page.png', bytes), bytes);
    ctx.text('The dot is red now.');
  });
  assert.equal(reply.attachments.length, 1);
  const [a] = reply.attachments;
  assert.deepEqual({ kind: a.kind, name: a.name, type: a.type, size: a.size }, { kind: 'file', name: 'page.png', type: 'image/png', size: bytes.length });
  assert.deepEqual(await f.rt.blobs.get(f.rt.s.files[a.fileId].sha256), bytes);
});

test('a picture a script the agent wrote made is on its reply', async () => {
  const { names } = await replyOf(async (f, ctx, file) => {
    ctx.toolUse({ id: 'w', name: 'Write', input: { file_path: '/tmp/shot.mjs', content: "await page.screenshot({ path: 'page.png' });" } });
    await opens(f, ctx, file('page.png', png(59, 40)), png(59, 40));
    ctx.text('Done.');
  });
  assert.deepEqual(names, ['page.png']);
});

test('an agent the reply mentions gets the picture with the message, and finds it by reading the reply later', async () => {
  const bytes = png(61, 40);
  const { f, reply } = await replyOf(async (f, ctx, file) => {
    makes(ctx, 'page.png');
    await opens(f, ctx, file('page.png', bytes), bytes);
    ctx.text('@beta please check the dot.');
  });
  await f.idle();
  const woken = f.adapter.given.filter((/** @type {any} */ g) => g.handle === 'beta').at(-1).message;
  assert.ok(messageParts(woken).some((p) => p.type === 'image' && p.source.data === bytes.toString('base64')));
  const read = await f.during('beta', (/** @type {any} */ c) => f.mcp(c, f.sb, 'read_message', { id: reply.id }));
  assert.ok(read.result.content.some((/** @type {any} */ p) => p.type === 'image' && p.data === bytes.toString('base64')));
});

test('a picture from before the turn, a subagent’s, a notebook’s and one no model takes stay off the reply', async () => {
  const off = { kept: false };
  const { names } = await replyOf(async (f, ctx, file) => {
    makes(ctx, 'old.png', 'theirs.png', 'analysis.ipynb', 'wide.png', 'large.png');
    await opens(f, ctx, file('old.png', png(62, 40), 60_000), png(62, 40), off);
    await opens(f, ctx, file('theirs.png', png(63, 40)), png(63, 40), { parent: 'call_agent', kept: false });
    await opens(f, ctx, file('analysis.ipynb', png(65, 40)), png(65, 40), off);
    await opens(f, ctx, file('wide.png', png(REVIEW_PICTURES.side + 1, 2)), png(REVIEW_PICTURES.side + 1, 2), off);
    await opens(f, ctx, file('large.png', png(64, 40)), sized(OPENED_PICTURES.bytes + 1000), off);
    ctx.text('Done.');
  });
  assert.deepEqual(names, []);
});

test('a page looked at again shows its newest picture once, and only the last few pictures go on the reply', async () => {
  const last = png(70, 40);
  const { f, reply, names } = await replyOf(async (f, ctx, file) => {
    makes(ctx, 'page.png', 'w0.png', 'w1.png', 'w2.png', 'w3.png', 'copy.png');
    await opens(f, ctx, file('page.png', png(69, 40)), png(69, 40));
    for (let i = 0; i < OPENED_PICTURES.count; i++) await opens(f, ctx, file(`w${i}.png`, png(71 + i, 40)), png(71 + i, 40));
    await opens(f, ctx, file('copy.png', last), last);
    await opens(f, ctx, file('page.png', last), last);
    ctx.text('Done.');
  });
  assert.deepEqual(names, ['w1.png', 'w2.png', 'w3.png', 'page.png']);
  assert.deepEqual(await f.rt.blobs.get(f.rt.s.files[reply.attachments.at(-1).fileId].sha256), last);
});

test('a picture opened before a later edit of the page is dropped, and one opened after it is shown', async () => {
  const { names } = await replyOf(async (f, ctx, file) => {
    makes(ctx, 'before.png', 'after.png');
    await opens(f, ctx, file('before.png', png(76, 40)), png(76, 40));
    ctx.toolUse({ id: 'edit', name: 'Edit', input: { file_path: 'page.css', old_string: 'a', new_string: 'b' } });
    await opens(f, ctx, file('after.png', png(77, 40)), png(77, 40));
    ctx.text('Done.');
  });
  assert.deepEqual(names, ['after.png']);
});

test('words, tests and SQL written after the last look leave its picture on the reply', async () => {
  const { names } = await replyOf(async (f, ctx, file) => {
    makes(ctx, 'page.png');
    await opens(f, ctx, file('page.png', png(82, 40)), png(82, 40));
    for (const path of [
      '/tmp/pr-body.md',
      'CHANGELOG.md',
      'notes.txt',
      '/tmp/message',
      'dot.spec.mjs',
      'Dot.test.tsx',
      'test_dot.py',
      'dot_test.go',
      'seed.sql',
    ])
      ctx.toolUse({ id: path, name: 'Write', input: { file_path: path, content: 'x' } });
    ctx.text('Done.');
  });
  assert.deepEqual(names, ['page.png']);
});

test('a picture opened after another command takes the place of those from the look before it, and a command alone drops none', async () => {
  const { names } = await replyOf(async (f, ctx, file) => {
    makes(ctx, 'wide.png', 'narrow.png');
    await opens(f, ctx, file('wide.png', png(78, 40)), png(78, 40));
    await opens(f, ctx, file('narrow.png', png(79, 40)), png(79, 40));
    makes(ctx, 'wide2.png', 'narrow2.png');
    await opens(f, ctx, file('wide2.png', png(80, 40)), png(80, 40));
    await opens(f, ctx, file('narrow2.png', png(81, 40)), png(81, 40));
    ctx.toolUse({ id: 'status', name: 'Bash', input: { command: 'git status' } });
    ctx.text('Done.');
  });
  assert.deepEqual(names, ['wide2.png', 'narrow2.png']);
});

test('a turn that said nothing shows no picture', async () => {
  const { f } = await replyOf(async (f, ctx, file) => {
    makes(ctx, 'page.png');
    await opens(f, ctx, file('page.png', png(75, 40)), png(75, 40));
  });
  assert.ok(f.rt.store.items(f.t.id).every((/** @type {any} */ i) => !i.attachments?.length));
  assert.equal(Object.keys(f.rt.s.files).length, 0);
});

test('Claude Code’s Read of an image file reaches the turn as a picture, and other results don’t', () => {
  /** @type {any[]} */ const results = [];
  const quiet = new Proxy(
    { state: {}, toolResult: (/** @type {any} */ r) => results.push(r) },
    { get: (o, k) => (k in o ? o[/** @type {'state'} */ (k)] : () => {}) },
  );
  const mapper = createStreamMapper(quiet);
  const result = (/** @type {string} */ id, /** @type {any} */ content) => ({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
  });
  mapper.push(result('a', [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }]));
  mapper.push(result('b', 'plain text'));
  assert.deepEqual(
    results.map((r) => r.pictures),
    [['AAAA'], undefined],
  );
});
