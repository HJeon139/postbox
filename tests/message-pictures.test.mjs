// The pictures a person attaches to a message reach the agents as pictures (#2896): in the turn the message starts, for
// a backend that takes image parts, and from read_message on that message, for one that sees a tool’s images.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../server/adapters/agy-capabilities.mjs';
import { messageParts } from '../server/adapters/attached-pictures.mjs';
import { CLAUDE_CODE_CAPABILITIES, ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { CODEX_CAPABILITIES } from '../server/adapters/codex.mjs';
import { KIRO_CAPABILITIES } from '../server/adapters/kiro-cli.mjs';
import { withAttachedPictures } from '../server/message-pictures.mjs';
import { onTool } from '../server/remote/turns-tools.mjs';
import { roomFor } from '../server/review-picture-room.mjs';
import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { MESSAGE_FILE, REMOTE_LIMITS, validateMessage } from '../shared/remote-protocol.mjs';
import * as arrange from './arrange.mjs';
import { forbidden, remoteCtx, starts } from './claude-code-remote-fixture.mjs';
import { createFakeDaemon, fixtureLines } from './fake-daemon.mjs';
import { png } from './png.mjs';
import { room, sized } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

const SEES = { promptImages: 'parts', images: true };
const BACKENDS = { 'Claude Code': CLAUDE_CODE_CAPABILITIES, Codex: CODEX_CAPABILITIES, Antigravity: AGY_CAPABILITIES, Kiro: KIRO_CAPABILITIES };
const imagesIn = (/** @type {any[]} */ parts) => parts.filter((p) => p.type === 'image');

/** Stores an upload and gives the attachment that names it. @param {any} f @param {string} name @param {Buffer} bytes @param {string} [type] */
async function upload(f, name, bytes, type = 'image/png') {
  const { sha256 } = await f.rt.blobs.put(bytes);
  const id = `fi_${sha256.slice(0, 12)}`;
  f.rt.store.emit('file', { id, name, type, size: bytes.length, sha256, at: 1 });
  return { kind: 'file', fileId: id, name, type };
}

/** A room, and the message its beta’s turn is given when the person sends these files. @param {[string, Buffer, string?][]} files @param {any} [caps] */
async function sentWith(files, caps = SEES) {
  const f = await room(undefined, caps);
  const attachments = [];
  for (const [name, bytes, type] of files) attachments.push(await upload(f, name, bytes, type));
  f.rt.sendMessage(f.t.id, { text: '@beta what is this?', attachments });
  await f.idle();
  return { ...f, message: f.adapter.given.filter((/** @type {any} */ g) => g.handle === 'beta').at(-1).message };
}

test('#2896 a picture the person attaches goes to Claude Code as an image part, after its name', async () => {
  const bytes = png(40, 30);
  const { message } = await sentWith([['mock.png', bytes]]);
  const parts = messageParts(message);
  const at = parts.findIndex((p) => p.type === 'image');
  assert.match(parts[at - 1].text, /mock\.png, attached to the message/);
  assert.deepEqual(parts[at].source, { type: 'base64', media_type: 'image/png', data: bytes.toString('base64') });
});

test('#2896 a file that isn’t a picture a model takes stays a file: text, a PNG in name only, one too wide', async () => {
  const wide = png(REVIEW_PICTURES.side + 1, 2);
  const { message } = await sentWith([
    ['notes.txt', Buffer.from('notes'), 'text/plain'],
    ['fake.png', Buffer.from('not a picture at all')],
    ['wide.png', wide],
    ['real.png', png(41, 30)],
  ]);
  const own = messageParts(message).filter((p) => p.type === 'text' && /attached to the message/.test(p.text));
  assert.deepEqual(
    own.map((p) => p.text),
    ['Picture real.png, attached to the message:'],
  );
});

test('#2896 what the person attached and a review’s pictures keep to one turn’s limits together', async () => {
  const half = Math.floor(REVIEW_PICTURES.bytes * 0.6);
  const { message } = await sentWith([
    ['one.png', sized(half)],
    ['two.png', sized(half, 0x20)],
  ]);
  assert.deepEqual(
    message.attachedPictures.map((/** @type {any} */ p) => p.name),
    ['one.png'],
  );
  const left = await roomFor(message, () => null, { remote: false, as: 'parts' });
  assert.equal(left.count, REVIEW_PICTURES.count - 1);
  assert.equal(left.bytes, REVIEW_PICTURES.bytes - message.attachedPictures[0].size);
});

test('#2896 a backend that takes no image parts gets the message as before', async () => {
  const { message } = await sentWith([['mock.png', png(40, 30)]], { promptImages: 'paths' });
  assert.equal(message.attachedPictures, undefined);
});

test('#2896 on a host, Claude Code reads an attached picture from its stdin file, within that file’s limit', async () => {
  const { message } = await sentWith([['mock.png', png(40, 30)]]);
  const d = createFakeDaemon({ lines: fixtureLines('block') });
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-message-pictures-'), ...forbidden() });
  await adapter.deliver({}, { kind: 'user', text: 'What is this?', attachedPictures: message.attachedPictures }, remoteCtx(d));
  const [start] = starts(d);
  assert.equal(start.argv[start.argv.indexOf('--input-format') + 1], 'stream-json');
  const file = start.files.find((/** @type {any} */ x) => x.name === MESSAGE_FILE).text;
  assert.equal(imagesIn(JSON.parse(file).message.content).length, 1);
  const long = { kind: 'user', text: 'x'.repeat(REMOTE_LIMITS.fileBytes - 100_000), attachedPictures: [] };
  assert.ok((await roomFor(long, () => null, { remote: true, as: 'parts' })).bytes < 40_000, 'the prompt’s text takes from it');
});

/** Posts a message with a picture, which no turn of beta’s is given, and lets beta read it. */
async function reads(/** @type {any} */ caps, /** @type {(f: any, item: any, call: (args: any) => Promise<any>) => Promise<any>} */ step) {
  const f = await room(undefined, caps);
  const attachments = [await upload(f, 'mock.png', png(40, 30))];
  const item = arrange.post(f.rt, f.t.id, { kind: 'user', text: 'The mock.', attachments });
  return f.during('beta', (/** @type {any} */ c) => step(f, item, (args) => f.mcp(c, f.sb, 'read_message', args)));
}
const contentOf = (/** @type {any} */ r) => (r.result ?? r.body?.result ?? r).content;

for (const [name, capabilities] of Object.entries(BACKENDS))
  test(`#2896 ${name}: a history line names the read that shows an earlier message’s picture, and the read gives it`, async () => {
    await reads(capabilities, async (f, item, call) => {
      assert.match(arrange.describeItem(f.rt, item, f.sb), new RegExp(`read_message \\{ id: "${item.id}" \\} shows you the picture\\.`));
      const content = contentOf(await call({ id: item.id }));
      assert.equal(imagesIn(content).length, 1);
      assert.match(content[0].text, /The pictures attached to this message follow, each after its name: mock\.png\./);
    });
  });

test('#2896 pictures names which of a message’s to give, and a wrong name gives none', async () => {
  await reads(SEES, async (_f, item, call) => {
    assert.equal(imagesIn(contentOf(await call({ id: item.id, pictures: ['mock.png'] }))).length, 1);
    const wrong = contentOf(await call({ id: item.id, pictures: ['other.png'] }));
    assert.equal(imagesIn(wrong).length, 0);
    assert.match(wrong[0].text, /no picture named “other\.png”.*mock\.png/);
  });
});

test('#2896 a message the person removed gives no picture', async () => {
  await reads(SEES, async (f, item, call) => {
    f.rt.threads.patchItem(f.t.id, item.id, { removed: true });
    assert.equal(imagesIn(contentOf(await call({ id: item.id }))).length, 0);
  });
  await reads(SEES, async (f, item, call) => {
    f.rt.threads.patchItem(f.t.id, item.id, { removedFor: [f.sb.id] });
    assert.equal(imagesIn(contentOf(await call({ id: item.id }))).length, 0);
  });
});

test('#2896 a backend that sees no image in a tool’s answer still gets the path', async () => {
  await reads({ promptImages: 'paths' }, async (_f, item, call) => {
    const content = contentOf(await call({ id: item.id }));
    assert.equal(imagesIn(content).length, 0);
    assert.match(content[0].text, /mock\.png at .*\.png/);
  });
});

test('#2896 a hosted read carries a message’s picture only where the daemon and its shim take one', async () => {
  await reads(SEES, async (f, item) => {
    /** @type {any[]} */
    const replies = [];
    const turn = f.rt.turns.get(f.sb.id);
    const rts = {
      rt: f.rt,
      needed: new Map([['h1', { link: { send: (/** @type {any} */ m) => replies.push(m) > 0 } }]]),
      applying: new Set(),
      byTurn: new Map([['ht_1', { sessionId: f.sb.id, rt: { ...turn, remote: { hostId: 'h1' } } }]]),
    };
    await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht_1', id: 'c1', name: 'read_message', args: { id: item.id }, images: true });
    await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht_1', id: 'c2', name: 'read_message', args: { id: item.id } });
    assert.deepEqual(
      replies[0].images.map((/** @type {any} */ i) => i.name),
      ['mock.png'],
    );
    assert.equal(validateMessage('postbox-to-daemon', replies[0]).ok, true);
    assert.equal(replies[1].images, undefined);
    assert.match(replies[1].text, /can’t carry its pictures/);
  });
});

test('#2896 a stored file whose bytes changed is never sent', async () => {
  const { message } = await sentWith([['mock.png', png(40, 30)]]);
  const sha256 = createHash('sha256').update('other').digest('hex');
  assert.equal(imagesIn(messageParts({ attachedPictures: [{ ...message.attachedPictures[0], sha256 }] })).length, 0);
});

test('#2896 the line for an earlier message says how to see its picture, to an agent that sees a tool’s images', async () => {
  await reads(SEES, async (f, item) => {
    assert.match(arrange.describeItem(f.rt, item, f.sb), new RegExp(`read_message \\{ id: "${item.id}" \\} shows you the picture\\.`));
  });
  await reads({ promptImages: 'paths' }, async (f, item) => {
    assert.doesNotMatch(arrange.describeItem(f.rt, item, f.sb), /shows you/);
  });
});

test('#2896 pictures that share a name each get one of their own, so a second read gives the one the first left out', async () => {
  const f = await room(undefined, SEES);
  const big = Math.floor(REVIEW_PICTURES.bytes * 0.45);
  const attachments = [];
  for (const grey of [0x20, 0x40, 0x60]) attachments.push(await upload(f, 'image.png', sized(big, grey)));
  const item = arrange.post(f.rt, f.t.id, { kind: 'user', text: 'Three.', attachments });
  const sent = new Set();
  await f.during('beta', async (/** @type {any} */ c) => {
    const first = contentOf(await f.mcp(c, f.sb, 'read_message', { id: item.id }));
    assert.equal(imagesIn(first).length, 2);
    assert.match(first[0].text, /each after its name: image\.png, image\.png \(2\)\./);
    const pictures = JSON.parse(first[0].text.match(/pictures: (\[.*?\]) \} gives them/)[1]);
    assert.deepEqual(pictures, ['image.png (3)']);
    const second = contentOf(await f.mcp(c, f.sb, 'read_message', { id: item.id, pictures }));
    for (const i of [...imagesIn(first), ...imagesIn(second)]) sent.add(i.data);
    assert.doesNotMatch(second[0].text, /Not here/);
  });
  assert.equal(sent.size, 3, 'each of the three was given');
});

test('#2896 a name already taken by another picture isn’t given twice', async () => {
  const { message } = await sentWith([
    ['a.png', png(10, 10)],
    ['a.png (2)', png(11, 10)],
    ['a.png', png(12, 10)],
  ]);
  const names = message.attachedPictures.map((/** @type {any} */ p) => p.name);
  assert.equal(new Set(names).size, 3, names.join(', '));
});

test('#2896 a later page of a long message gives no picture again', async () => {
  await reads(SEES, async (_f, item, call) => {
    assert.equal(imagesIn(contentOf(await call({ id: item.id, from: 1 }))).length, 0);
  });
});

test('#2896 the same picture attached twice goes once, and a queued message’s goes with the turn that takes it', async () => {
  const f = await room(undefined, SEES);
  const [a, b] = [await upload(f, 'a.png', png(20, 20)), await upload(f, 'b.png', png(21, 20))];
  const turn = { threadId: f.t.id };
  const queued = { kind: 'user', text: 'First.', attachments: [a, a], messages: [{ kind: 'user', text: 'Then.', attachments: [b] }] };
  const adapter = { capabilities: SEES };
  const given = await withAttachedPictures(f.rt, turn, queued, () => null, { adapter, hostId: null });
  assert.deepEqual(
    given.attachedPictures.map((/** @type {any} */ p) => p.name),
    ['a.png', 'b.png'],
  );
  for (const plain of [
    { ...queued, slash: true },
    { ...queued, attach: 'ht_1' },
  ])
    assert.equal(
      withAttachedPictures(f.rt, turn, plain, () => null, { adapter, hostId: null }),
      plain,
      'a command or a replay carries none',
    );
});

test('#2896 an upload that never arrived isn’t promised as a picture, and one whose file is gone is called that', async () => {
  await reads(SEES, async (f, item, call) => {
    const lost = arrange.post(f.rt, f.t.id, { kind: 'user', text: 'Lost.', attachments: [{ kind: 'file', name: 'lost.png', type: 'image/png' }] });
    assert.doesNotMatch(arrange.describeItem(f.rt, lost, f.sb), /shows you/);
    const { sha256 } = f.rt.store.state.files[item.attachments[0].fileId];
    for (const path of [f.rt.assets.attachmentPath(f.t.id, item.attachments[0]), f.rt.blobs.pathOf(sha256)]) rmSync(path);
    const [said] = contentOf(await call({ id: item.id }));
    assert.match(said.text, /couldn’t be read from Postbox’s store: mock\.png/);
    assert.doesNotMatch(said.text, /Not a picture/);
  });
});
