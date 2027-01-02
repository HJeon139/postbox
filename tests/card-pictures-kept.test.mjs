// When a card’s picture is taken again, kept, given and given up on (designs/architecture/card-pictures.md): a kept one is
// of the card as it’s drawn now, one that failed is tried again, and a reviewer never loses one without a word.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { messageParts } from '../server/adapters/attached-pictures.mjs';
import { CODEX_CAPABILITIES } from '../server/adapters/codex.mjs';
import { viewOf } from '../server/view-app/view-of.mjs';
import { REVIEW_PICTURES } from '../shared/limits.mjs';
import * as arrange from './arrange.mjs';
import { allowNow, b64, DRAFT, data, review, shot, table, text, withBrowser } from './card-pictures-room.mjs';
import { png } from './png.mjs';

const choice = (prompt = 'Which?') => ({
  id: 'pick',
  type: 'choice',
  version: 1,
  prompt,
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  fallback: 'Pick.',
});
const one = (/** @type {number} */ n, more = {}) => ({ parts: [shot(n)], total: 20, shown: 20, blocked: 0, ...more });
const itemOf = (/** @type {any} */ f, /** @type {string} */ id) => f.rt.store.items(f.t.id).findLast((/** @type {any} */ i) => i.block?.id === id);

/** What a turn’s message said and carried of cards. @param {any} given */
const cardsIn = (given) =>
  messageParts(given.message)
    .filter((/** @type {any} */ p) => p.type === 'text' && /The card “/.test(p.text))
    .map((/** @type {any} */ p) => p.text);

test('a card the person answered again is drawn again, never as it was answered before', async () => {
  const f = await withBrowser();
  await f.call('show_block', { block: choice() });
  const pick = async (/** @type {string} */ id) => {
    const it = itemOf(f, 'pick');
    await f.rt.act(f.t.id, it.id, 'choose', { selected: [id] }, it.revision ?? 1);
    await f.idle();
  };
  await pick('a');
  const first = data(await f.call('read_message', { id: 'pick' }, 'beta'));
  await f.call('update_block', { block: choice('Again?') });
  await f.call('update_block', { block: choice() });
  await pick('b');
  const again = data(await f.call('read_message', { id: 'pick' }, 'beta'));
  assert.equal(again.length, 1);
  assert.notDeepEqual(again, first);
});

test('a review is drawn again once a reviewer gave its word, which its header shows', async () => {
  const f = await withBrowser();
  await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) });
  const before = f.asked.length;
  const word = await f.call('review_block', { blockId: 'plan', verdict: 'approve', comments: [] }, 'beta');
  assert.equal(word.result.isError, false, text(word));
  assert.equal(data(await f.call('read_message', { id: 'plan' })).length, 1);
  assert.equal(f.asked.length, before + 1);
});

test('a card is drawn again when the person’s window or theme changed', async () => {
  const f = await withBrowser();
  await f.call('show_block', { block: table() });
  viewOf(f.rt).noteWindow({ width: 1600, height: 900, column: 800, theme: 'dark' });
  assert.deepEqual(data(await f.call('view_app', { appId: 'who' })), [b64(2)]);
  assert.deepEqual([f.asked[1].width, f.asked[1].theme], [1600, 'dark']);
});

test('a picture that couldn’t be taken, or was still being drawn, is taken again at the next call', async () => {
  const f = await withBrowser({
    capture: async (_, n) => {
      if (n === 1) throw new Error('The page broke.');
      return one(n, { unfinished: n === 2 });
    },
  });
  assert.match(text(await f.call('show_block', { block: table() })), /The page broke/);
  const half = await f.call('read_message', { id: 'who' });
  assert.deepEqual(data(half), [b64(2)]);
  assert.match(text(half), /still being drawn/);
  assert.deepEqual(data(await f.call('read_message', { id: 'who' })), [b64(3)]);
  assert.deepEqual(data(await f.call('read_message', { id: 'who' })), [b64(3)], 'a whole one is kept');
});

test('a card that changed while it was drawn isn’t kept as the one it was', async () => {
  /** @type {any} */
  let f;
  f = await withBrowser({
    capture: async (_, n) => {
      // The page draws what the store holds by then.
      if (n === 1) arrange.setItem(f.rt, f.t.id, itemOf(f, 'who').id, { block: table('Grace') });
      return one(n);
    },
  });
  await f.call('show_block', { block: table() });
  arrange.setItem(f.rt, f.t.id, itemOf(f, 'who').id, { block: table('Ada') });
  assert.deepEqual(data(await f.call('read_message', { id: 'who' })), [b64(2)]);
});

test('a reviewer who owes several reviews gets what fits, hears which are left, and gets those next', async () => {
  const f = await withBrowser({
    answer: null,
    capture: async (_, n) => ({ parts: [1, 2, 3].map((p) => shot(n * 10 + p)), total: 20, shown: 20, blocked: 0 }),
  });
  for (let n = 0; n < 4; n++) await f.call('show_block', { block: { ...review(DRAFT, { required: ['beta'] }), id: `plan-${n}` } });
  allowNow(f);
  const seen = new Set();
  for (let turn = 0; turn < 3; turn++) {
    f.rt.sendMessage(f.t.id, { text: '@beta go on' });
    await f.idle();
    const lines = cardsIn(f.turnsOf('beta').at(-1));
    for (const id of ['plan-0', 'plan-1', 'plan-2', 'plan-3']) {
      const parts = lines.filter((/** @type {string} */ l) => l.startsWith(`The card “${id}”`)).length;
      assert.ok(parts === 0 || parts === 3, `${id} came whole or not at all: ${parts}`);
      if (parts) seen.add(id);
    }
    if (turn === 0) assert.match(lines.join('\n'), /No room here for the pictures of “plan-\d”/);
  }
  assert.equal(seen.size, 4, 'each came in the end');
});

test('a reviewer’s turn whose picture failed gets it in the next', async () => {
  const f = await withBrowser({
    answer: null,
    capture: async (_, n) => {
      if (n <= 2) throw new Error('The page broke.');
      return one(n);
    },
  });
  await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) });
  allowNow(f);
  const counts = [];
  for (let turn = 0; turn < 3; turn++) {
    f.rt.sendMessage(f.t.id, { text: '@beta go on' });
    await f.idle();
    counts.push(cardsIn(f.turnsOf('beta').at(-1)).length);
  }
  assert.ok(counts[0] === 0 && counts.some((n) => n > 0), JSON.stringify(counts));
});

test('Stop ends a reviewer’s turn at once while its picture hangs', async () => {
  const f = await withBrowser({ answer: null, capture: () => new Promise(() => {}) });
  await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) });
  allowNow(f);
  const exited = new Promise((done) => f.rt.bus.on('turn.exited', () => done(Date.now())));
  f.rt.sendMessage(f.t.id, { text: '@beta what time is it?' });
  while (!f.asked.length) await new Promise((r) => setTimeout(r, 5));
  const at = Date.now();
  f.rt.stop(f.sb.id, { by: 'you' });
  assert.ok((await exited) - at < 2000, 'not the 8 seconds a picture may take');
});

test('calls on one hung picture wait for it once between them', async () => {
  const f = await withBrowser({ capture: () => new Promise(() => {}) });
  const at = Date.now();
  await f.call('show_block', { block: table() });
  const first = Date.now() - at;
  assert.match(text(await f.call('read_message', { id: 'who' })), /couldn’t take a picture/);
  assert.ok(Date.now() - at - first < 2000, 'the second didn’t wait again');
});

test('Codex’s files are each card’s own, and reads at the same time all work', async () => {
  const f = await withBrowser({ capabilities: CODEX_CAPABILITIES });
  const pathIn = (/** @type {any} */ out) => /(\/\S+\.postbox\/view\/card-\S+?\.png)/.exec(text(out))?.[1] ?? assert.fail(text(out));
  const mine = pathIn(await f.call('show_block', { block: table() }));
  const shown = await f.call('show_block', { block: table('Grace') }, 'beta');
  const theirs = pathIn(shown);
  assert.notEqual(mine, theirs, 'two cards an agent calls the same keep a file each');
  assert.deepEqual(await readFile(mine), shot(1));
  const reads = await f.during('alpha', async (/** @type {any} */ c) => {
    const all = await Promise.all([1, 2, 3, 4, 5, 6].map(() => f.mcp(c, f.sa, 'read_message', { id: itemOf(f, 'who').id })));
    c.text('Read.');
    return all;
  });
  for (const out of reads) assert.ok(pathIn(out));
});

/** What the next turn of beta’s carried of cards. @param {any} f @param {any} [more] */
async function nextTurn(f, more = {}) {
  f.rt.sendMessage(f.t.id, { text: '@beta go on', ...more });
  await f.idle();
  return cardsIn(f.turnsOf('beta').at(-1));
}

test('a review revised while a reviewer’s turn drew it comes again, as it is now', async () => {
  /** @type {any} */
  let f;
  let revised = false;
  f = await withBrowser({
    answer: null,
    capture: async (at, n) => {
      const it = itemOf(f, 'plan');
      if (!revised && at.itemId === it.id) {
        revised = true;
        arrange.setItem(f.rt, f.t.id, it.id, { block: { ...it.block, content: `${DRAFT}\n\nMore.` }, revision: 2 });
      }
      return one(n);
    },
  });
  await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) });
  allowNow(f);
  const hasPlan = (/** @type {string[]} */ lines) => lines.some((l) => l.includes('“plan”'));
  assert.ok(hasPlan(await nextTurn(f)));
  assert.ok(hasPlan(await nextTurn(f)), 'the new revision, which the first picture was not taken for');
  assert.ok(!hasPlan(await nextTurn(f)), 'and only once');
});

test('a card that a fuller turn has no room for waits for the next, rather than being cut', async () => {
  const f = await withBrowser({ answer: null, capture: async (_, n) => ({ parts: [1, 2, 3].map((p) => shot(n * 10 + p)), total: 20, shown: 20, blocked: 0 }) });
  await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) });
  allowNow(f);
  const attachments = [];
  for (let n = 0; n < REVIEW_PICTURES.count - 2; n++) {
    const bytes = png(200 + n, 10);
    const { sha256 } = await f.rt.blobs.put(bytes);
    f.rt.store.emit('file', { id: `fi_${n}`, name: `${n}.png`, type: 'image/png', size: bytes.length, sha256, at: 1 });
    attachments.push({ kind: 'file', fileId: `fi_${n}`, name: `${n}.png`, type: 'image/png' });
  }
  assert.deepEqual(await nextTurn(f, { attachments }), []);
  assert.equal((await nextTurn(f)).filter((l) => l.startsWith('The card “plan”')).length, 3);
});

test('a card whose picture keeps failing is tried in two of a reviewer’s turns, not in every one', async () => {
  const f = await withBrowser({
    answer: null,
    capture: async () => {
      throw new Error('The page broke.');
    },
  });
  await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) });
  allowNow(f);
  for (let turn = 0; turn < 4; turn++) await nextTurn(f);
  const { id } = itemOf(f, 'plan');
  assert.equal(f.asked.filter((a) => a.itemId === id).length, 2);
});

test('a card whose picture is too large for any turn is never promised, nor looked at again', async () => {
  /** @type {any} */
  let f;
  f = await withBrowser({
    answer: null,
    capture: async (at, n) => one(n, at.itemId === itemOf(f, 'plan').id ? { parts: [Buffer.alloc(REVIEW_PICTURES.bytes + 1)] } : {}),
  });
  await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) });
  allowNow(f);
  const first = await nextTurn(f);
  assert.ok(first.length, 'the other review it owes came');
  assert.doesNotMatch(first.join('\n'), /plan/);
  const asked = f.asked.length;
  arrange.setItem(f.rt, f.t.id, itemOf(f, 'plan').id, { asked: {} });
  await nextTurn(f);
  assert.equal(f.asked.length, asked);
});
