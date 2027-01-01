// What a review’s pictures do at the edges of a turn (#2581): a Stop while they’re made ready, a switch of backend, a
// review updated while a read runs, a picture larger than any turn or read carries, a typed copy that isn’t what it
// was, and what a host turn gives Kiro and Claude Code. Each fails on the first version of the fix.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lstat, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { attachmentPaths } from '../server/adapters/remote-turn.mjs';
import { carryAttachments } from '../server/remote/attachments.mjs';
import { MESSAGE_FILE } from '../shared/remote-protocol.mjs';
import * as arrange from './arrange.mjs';
import { forbidden, remoteCtx, starts } from './claude-code-remote-fixture.mjs';
import { createFakeDaemon, fixtureLines } from './fake-daemon.mjs';
import * as kiro from './kiro-cli-remote-fixture.mjs';
import { imageParts, room, sized } from './review-pictures-room.mjs';

const names = (/** @type {any} */ given) => given?.message.pictures?.given.map((/** @type {any} */ p) => p.name) ?? [];
const typed = (/** @type {unknown} */ path) => typeof path === 'string' && path.includes('.typed/');

/** Holds the first stat or lstat of a typed copy until `resume` is called. */
function holdTyped(root) {
  const { stat, lstat: lstatOf } = fs.promises;
  let resume = () => {};
  const restore = () => {
    fs.promises.stat = stat;
    fs.promises.lstat = lstatOf;
    syncBuiltinESMExports();
  };
  const held = new Promise((ready) => {
    const wrap =
      (/** @type {any} */ real) =>
      async (/** @type {any} */ path, /** @type {any[]} */ ...rest) => {
        if (typed(path) && String(path).includes(root)) {
          restore();
          await new Promise((ok) => {
            resume = () => ok(undefined);
            ready(undefined);
          });
        }
        return real(path, ...rest);
      };
    fs.promises.stat = wrap(stat);
    fs.promises.lstat = wrap(lstatOf);
    syncBuiltinESMExports();
  });
  return { held, resume: () => resume(), restore };
}

test('a Stop while a turn’s pictures are made ready records none, and the next turn carries them', async () => {
  const f = await room();
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  const hold = holdTyped(f.root);
  try {
    const before = f.turnsOf('beta').length;
    f.rt.sendMessage(f.t.id, { text: '@beta go' });
    await hold.held;
    const running = f.rt.turns.get(f.sb.id);
    arrange.stopTurn(f.rt, f.sb.id);
    hold.resume();
    await running.exited;
    await f.idle();
    assert.equal(f.turnsOf('beta').length - before, 0, 'the stopped turn never reached its adapter');
    assert.equal(f.rt.s.sessions[f.sb.id].reviewPictures?.[f.item().id], undefined, 'and recorded nothing');
    await f.during('beta');
    assert.deepEqual(names(f.turnsOf('beta').at(-1)), ['chart.png']);
  } finally {
    hold.restore();
  }
});

test('a switch to another backend sends the pictures into its conversation once', async () => {
  const f = await room(undefined, undefined, { before: (adapter) => adapter.queue('beta', async (ctx) => ctx.saveState({ claudeSessionId: 'old' })) });
  /** @type {(m: any) => void} */
  let receive = () => {};
  f.rt.adapters.register({
    name: 'codex',
    capabilities: { promptImages: 'paths' },
    async folderFor() {
      return join(f.root, 'work');
    },
    async deliver(/** @type {any} */ _se, /** @type {any} */ message, /** @type {any} */ ctx) {
      ctx.saveState({ codexThreadId: 'new' });
      receive(message);
    },
  });
  f.rt.personas.update(f.sb.personaId, { backend: 'codex', model: 'gpt-5.5' });
  const counts = [];
  for (let i = 0; i < 2; i++) {
    const got = new Promise((ok) => {
      receive = ok;
    });
    f.rt.sendMessage(f.t.id, { text: '@beta go' });
    counts.push(/** @type {any} */ (await got).pictures?.given.length ?? 0);
    await f.idle();
  }
  assert.deepEqual(names(f.asked()), ['chart.png'], 'the old backend had them');
  assert.deepEqual(counts, [1, 0], 'the new one gets them at its first turn, and only then');
});

test('a read that a review update overtakes gives no picture of another revision than its text', async () => {
  const f = await room({ 'a.png': sized(1000, 1), 'b.png': sized(1000, 2) });
  await f.during('beta', (c) => f.mcp(c, f.sb, 'review_block', { blockId: 'viz', verdict: 'request_changes', comments: [{ line: 1, text: 'Revise it.' }] }));
  const original = f.rt.memory.reviewRead.bind(f.rt.memory);
  /** @type {() => void} */ let release = () => {};
  /** @type {() => void} */ let reached = () => {};
  const wait = new Promise((ok) => {
    release = () => ok(undefined);
  });
  const atRead = new Promise((ok) => {
    reached = () => ok(undefined);
  });
  f.rt.memory.reviewRead = async (/** @type {any[]} */ ...args) => {
    const result = await original(...args);
    reached();
    await wait;
    return result;
  };
  const read = f.during('beta', (c) => f.mcp(c, f.sb, 'read_message', { id: 'viz' }));
  await atRead;
  try {
    const update = new Promise((ok, fail) =>
      f.adapter.queue('alpha', async (c) => f.mcp(c, f.sa, 'update_block', { block: f.block('Revision two ![B](figs/b.png)', ['b.png']) }).then(ok, fail)),
    );
    f.rt.sendMessage(f.t.id, { text: '@alpha go' });
    assert.equal(/** @type {any} */ (await update).result.isError, false);
  } finally {
    release();
  }
  const out = /** @type {any} */ (await read);
  const reply = out.result.content[0].text;
  assert.match(reply, /!\[a\.png\]/, 'the text read is revision 1’s');
  assert.doesNotMatch(reply, /pictures of revision 2/);
  assert.match(reply, /changed to revision 2 while this read ran/);
  assert.equal(imageParts(out).length, 0);
});

test('a picture larger than any turn or read carries is given as a file to open, never “again”', async () => {
  const f = await room({ 'chart.png': sized(2_750_000) });
  const { message, ctx } = f.asked();
  const [left] = message.pictures.left;
  assert.equal(left.why, 'whole');
  assert.ok(left.path && ctx.readFiles.includes(left.path), 'its turn may read it');
  assert.match(
    formatMessage(message, ctx.pathOf),
    /larger than 2\.5 MB, more than any turn or read carries: open each of these, of it_\w+, with your file tool/,
  );
  const out = await f.during('beta', (c) => f.mcp(c, f.sb, 'read_message', { id: 'viz' }));
  const text = out.result.content[0].text;
  assert.equal(imageParts(out).length, 0);
  assert.doesNotMatch(text, /again returns them/);
  assert.ok(text.includes(left.path), 'the read gives its path');
  assert.deepEqual(await readFile(left.path), await readFile(join(f.root, 'work', 'figs', 'chart.png')));
});

test('a reviewer that opens files reads, at a later turn, a picture no turn carries', async () => {
  const f = await room({ 'chart.png': sized(2_750_000) }, {});
  const [left] = f.asked().message.pictures.left;
  const out = await f.during('beta', (c) => f.mcp(c, f.sb, 'read_message', { id: 'viz' }));
  const later = f.turnsOf('beta').at(-1);
  assert.ok(later.ctx.readFiles.includes(left.path), 'the later turn may read it too');
  assert.ok(out.result.content[0].text.includes(`- chart.png: ${left.path}`));
});

test('a typed copy that’s become a link is replaced by the picture’s own bytes, never followed', async () => {
  const f = await room();
  const [p] = f.asked().message.pictures.given;
  const original = await readFile(p.path);
  const elsewhere = join(f.root, 'elsewhere.png');
  await writeFile(elsewhere, Buffer.alloc(original.length, 7));
  await unlink(p.path);
  await symlink(elsewhere, p.path);
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  await f.during('beta');
  const [again] = f.turnsOf('beta').at(-1).message.pictures.given;
  assert.equal(again.path, p.path);
  assert.equal((await lstat(p.path)).isSymbolicLink(), false);
  assert.deepEqual(await readFile(p.path), original);
});

/** A review’s picture as a host turn of a backend of this kind carries it. @param {'parts' | 'paths' | 'files'} as */
async function hostPicture(as) {
  const f = await room(undefined, { promptImages: as });
  const { message, ctx } = f.asked();
  return { message, attachments: await carryAttachments(message, ctx.pathOf), p: message.pictures.given[0] };
}

/** The paths a Kiro start’s agent file lets it read. @param {any} start */
const kiroReads = (start) =>
  JSON.parse(start.agentFile.text)
    .permissions.rules.filter((/** @type {any} */ r) => r.capability === 'fs_read' && r.effect === 'allow')
    .flatMap((/** @type {any} */ r) => r.match);

test('a host turn’s Kiro, with Shell off, may read the picture its start carries, at that turn’s path', async () => {
  const { message, attachments, p } = await hostPicture('files');
  const s = await kiro.setup({ remote: { attachments }, persona: { tools: [], permissionMode: 'auto' } });
  const turn = s.adapter.deliver({}, message, s.ctx);
  const start = await kiro.startOf(s.d);
  kiro.play(s.d, start, 'first');
  await turn;
  const path = attachmentPaths(s.ctx, start.turn)(p);
  assert.ok(start.files.find((/** @type {any} */ x) => x.name === MESSAGE_FILE).text.includes(path));
  assert.deepEqual(kiroReads(start), [kiro.FOLDER, path]);
});

test('a fresh retry on a host lets Kiro read the picture at its new host turn’s path', async () => {
  const { message, attachments, p } = await hostPicture('files');
  const s = await kiro.setup({ state: { kiroSessionId: 'sess_gone' }, remote: { attachments }, persona: { tools: [], permissionMode: 'auto' } });
  const turn = s.adapter.deliver({}, message, s.ctx);
  const first = await kiro.startOf(s.d, 0);
  kiro.play(s.d, first, 'missing-session', 1);
  const second = await kiro.startOf(s.d, 1);
  kiro.play(s.d, second, 'first');
  await turn;
  assert.notEqual(first.turn, second.turn);
  assert.deepEqual(kiroReads(second), [kiro.FOLDER, attachmentPaths(s.ctx, second.turn)(p)]);
});

test('a host Claude Code turn whose picture’s file went before its parts were made reads one valid stream-json line that says so', async () => {
  const { message: made, p } = await hostPicture('parts');
  // A batch of its own, whose parts aren’t made yet: they’re made from the files as they are when its prompt is written.
  const message = { ...made, pictures: { ...made.pictures } };
  await unlink(p.path);
  const d = createFakeDaemon({ lines: fixtureLines('block') });
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', ...forbidden() });
  await adapter.deliver({}, message, remoteCtx(d));
  const [start] = starts(d);
  assert.equal(start.argv[start.argv.indexOf('--input-format') + 1], 'stream-json');
  const line = JSON.parse(start.files.find((/** @type {any} */ x) => x.name === MESSAGE_FILE).text);
  const texts = line.message.content.filter((/** @type {any} */ c) => c.type === 'text').map((/** @type {any} */ c) => c.text);
  assert.equal(line.message.content.filter((/** @type {any} */ c) => c.type === 'image').length, 0);
  assert.match(texts[0], /Not sent, as its file went as this message was made: chart\.png/);
  assert.doesNotMatch(texts[0], /come with this message: chart\.png/);
});
