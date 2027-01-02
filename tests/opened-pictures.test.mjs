// The pictures an agent made and opened in its turn go on its reply (server/opened-pictures.mjs): the person sees them
// there, and the agents the reply wakes get them as pictures.

import assert from 'node:assert/strict';
import { utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { messageParts } from '../server/adapters/attached-pictures.mjs';
import { createStreamMapper } from '../server/adapters/claude-stream.mjs';
import { OPENED_PICTURES, REVIEW_PICTURES } from '../shared/limits.mjs';
import { png } from './png.mjs';
import { room, sized } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

/** The turn that runs now. @param {any} f */
const turnOf = (f) => [...f.rt.turns.values()][0];

/**
 * In its turn, the agent opens a file as its harness reports it: the call, then a result that holds the picture, read
 * through once Postbox has stored it or `kept` is false. @param {any} f @param {any} ctx @param {string} path @param {Buffer} bytes @param {{ parent?: string, kept?: boolean }} [o]
 */
async function opens(f, ctx, path, bytes, { parent, kept = true } = {}) {
  const id = `call_${Math.random()}`;
  const before = turnOf(f).openedPictures?.get(path);
  ctx.toolUse({ id, name: 'Read', input: { file_path: path }, parent });
  ctx.toolResult({ id, pictures: [bytes.toString('base64')] });
  const now = () => turnOf(f).openedPictures?.get(path);
  for (let i = 0; i < (kept ? 20_000 : 200) && now() === before; i++) await new Promise((ok) => setImmediate(ok));
  assert.equal(now() !== before, kept, `${path} ${kept ? 'was' : 'wasn’t'} kept`);
}

/** Alpha’s turn in a room, and the reply it leaves. @param {(f: any, ctx: any, file: (name: string, bytes: Buffer, age?: number) => string) => Promise<void>} step */
async function replyOf(step) {
  const f = await room();
  const dir = tempDir('pb-opened-');
  const file = (/** @type {string} */ name, /** @type {Buffer} */ bytes, age = 0) => {
    const path = join(dir, name);
    writeFileSync(path, bytes);
    if (age) utimesSync(path, new Date(Date.now() - age), new Date(Date.now() - age));
    return path;
  };
  await f.during('alpha', (/** @type {any} */ ctx) => step(f, ctx, file));
  const reply = f.rt.store.items(f.t.id).findLast((/** @type {any} */ i) => i.kind === 'agent' && i.handle === 'alpha');
  return { f, reply, names: (reply?.attachments ?? []).map((/** @type {any} */ a) => a.name) };
}

test('a picture the agent made and opened is on its reply, as an upload the page shows', async () => {
  const bytes = png(60, 40);
  const { f, reply } = await replyOf(async (f, ctx, file) => {
    await opens(f, ctx, file('page.png', bytes), bytes);
    ctx.text('The dot is red now.');
  });
  assert.equal(reply.attachments.length, 1);
  const [a] = reply.attachments;
  assert.deepEqual({ kind: a.kind, name: a.name, type: a.type, size: a.size }, { kind: 'file', name: 'page.png', type: 'image/png', size: bytes.length });
  assert.deepEqual(await f.rt.blobs.get(f.rt.s.files[a.fileId].sha256), bytes);
});

test('an agent the reply mentions gets the picture with the message, and finds it by reading the reply later', async () => {
  const bytes = png(61, 40);
  const { f, reply } = await replyOf(async (f, ctx, file) => {
    await opens(f, ctx, file('page.png', bytes), bytes);
    ctx.text('@beta please check the dot.');
  });
  await f.idle();
  const woken = f.adapter.given.filter((/** @type {any} */ g) => g.handle === 'beta').at(-1).message;
  assert.ok(messageParts(woken).some((p) => p.type === 'image' && p.source.data === bytes.toString('base64')));
  const read = await f.during('beta', (/** @type {any} */ c) => f.mcp(c, f.sb, 'read_message', { id: reply.id }));
  assert.ok(read.result.content.some((/** @type {any} */ p) => p.type === 'image' && p.data === bytes.toString('base64')));
});

test('a picture from before the turn, a subagent’s and one no model takes stay off the reply', async () => {
  const { names } = await replyOf(async (f, ctx, file) => {
    await opens(f, ctx, file('old.png', png(62, 40), 60_000), png(62, 40), { kept: false });
    await opens(f, ctx, file('theirs.png', png(63, 40)), png(63, 40), { parent: 'call_agent', kept: false });
    await opens(f, ctx, file('wide.png', png(REVIEW_PICTURES.side + 1, 2)), png(REVIEW_PICTURES.side + 1, 2), { kept: false });
    await opens(f, ctx, file('large.png', png(64, 40)), sized(OPENED_PICTURES.bytes + 1000), { kept: false });
    ctx.text('Done.');
  });
  assert.deepEqual(names, []);
});

test('a page looked at again shows its newest picture once, and only the last few pictures go on the reply', async () => {
  const last = png(70, 40);
  const { f, reply, names } = await replyOf(async (f, ctx, file) => {
    await opens(f, ctx, file('page.png', png(69, 40)), png(69, 40));
    for (let i = 0; i < OPENED_PICTURES.count; i++) await opens(f, ctx, file(`w${i}.png`, png(71 + i, 40)), png(71 + i, 40));
    await opens(f, ctx, file('page.png', last), last);
    ctx.text('Done.');
  });
  assert.deepEqual(names, ['w1.png', 'w2.png', 'w3.png', 'page.png']);
  assert.deepEqual(await f.rt.blobs.get(f.rt.s.files[reply.attachments.at(-1).fileId].sha256), last);
});

test('a picture opened before a later edit is dropped, and one opened after it is shown', async () => {
  const { names } = await replyOf(async (f, ctx, file) => {
    await opens(f, ctx, file('before.png', png(76, 40)), png(76, 40));
    ctx.toolUse({ id: 'edit', name: 'Edit', input: { file_path: 'page.css', old_string: 'a', new_string: 'b' } });
    await opens(f, ctx, file('after.png', png(77, 40)), png(77, 40));
    ctx.text('Done.');
  });
  assert.deepEqual(names, ['after.png']);
});

test('a picture opened after another command takes the place of those from the look before it, and a command alone drops none', async () => {
  const { names } = await replyOf(async (f, ctx, file) => {
    await opens(f, ctx, file('wide.png', png(78, 40)), png(78, 40));
    await opens(f, ctx, file('narrow.png', png(79, 40)), png(79, 40));
    ctx.toolUse({ id: 'sed', name: 'Bash', input: { command: 'sed -i s/a/b/ style.css' } });
    await opens(f, ctx, file('wide2.png', png(80, 40)), png(80, 40));
    await opens(f, ctx, file('narrow2.png', png(81, 40)), png(81, 40));
    ctx.toolUse({ id: 'status', name: 'Bash', input: { command: 'git status' } });
    ctx.text('Done.');
  });
  assert.deepEqual(names, ['wide2.png', 'narrow2.png']);
});

test('a turn that said nothing shows no picture', async () => {
  const { f } = await replyOf(async (f, ctx, file) => {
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
