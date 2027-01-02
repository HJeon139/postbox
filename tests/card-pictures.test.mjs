// Agents see a card as it’s drawn (designs/architecture/card-pictures.md): its author in the answer that shows or updates
// it, its reviewers in the turn that asks them, and any reader from read_message. The browser here is a stand-in:
// tests/browser/card-pictures.spec.mjs draws real cards.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { messageParts } from '../server/adapters/attached-pictures.mjs';
import { CODEX_CAPABILITIES } from '../server/adapters/codex.mjs';
import { b64, DRAFT, data, review, shot, table, text, withBrowser } from './card-pictures-room.mjs';

test('the author gets the picture of the card it shows, and of each change to it', async () => {
  const f = await withBrowser();
  const shown = await f.call('show_block', { block: review() });
  assert.equal(shown.result.isError, false, text(shown));
  assert.deepEqual(data(shown), [b64(1)]);
  const revised = await f.call('update_block', { block: review(`${DRAFT}\n\nMore.`) });
  assert.equal(revised.result.isError, false, text(revised));
  assert.deepEqual(data(revised), [b64(2)]);
  const item = f.rt.store.items(f.t.id).find((/** @type {any} */ i) => i.block?.id === 'plan');
  assert.deepEqual([f.asked[1].threadId, f.asked[1].itemId], [f.t.id, item.id]);
});

test('a card with no revisions of its own, such as a table, gives its picture again only when it changed', async () => {
  const f = await withBrowser();
  assert.deepEqual(data(await f.call('show_block', { block: table() })), [b64(1)]);
  assert.deepEqual(data(await f.call('update_block', { block: table('Grace') })), [b64(2)]);
  assert.deepEqual(data(await f.call('update_block', { block: table('Grace') })), []);
  assert.equal(f.asked.length, 2);
});

test('a reviewer’s turn carries the card as it’s drawn, from the same capture its author got', async () => {
  // A capture takes a moment, so the author’s and the reviewer’s asks overlap, as they do in a room.
  const f = await withBrowser({
    capture: async (_, n) => {
      await new Promise((r) => setTimeout(r, 60));
      return { parts: [shot(n)], total: 20, shown: 20, blocked: 0 };
    },
  });
  const shown = data(await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) }));
  const turns = f.turnsOf('beta').filter((/** @type {any} */ g) => g.message.attachedPictures);
  assert.equal(turns.length, 1, 'one turn of beta’s carried the picture');
  const parts = messageParts(turns[0].message);
  const at = parts.findIndex((/** @type {any} */ p) => /card “plan”/.test(p.text));
  assert.ok(at >= 0, 'named before its picture');
  assert.equal(shown.length, 1);
  assert.equal(parts[at + 1].source?.data, shown[0], 'the picture goes as an image');
  const plan = f.rt.store.items(f.t.id).find((/** @type {any} */ i) => i.block?.id === 'plan');
  assert.equal(f.asked.filter((a) => a.itemId === plan.id).length, 1, 'one capture for both');
});

test('read_message gives the card’s picture to any agent that reads it', async () => {
  const f = await withBrowser();
  await f.call('show_block', { block: table() });
  assert.deepEqual(data(await f.call('read_message', { id: 'who' }, 'beta')), [b64(1)]);
  assert.deepEqual(data(await f.call('read_message', { id: 'who' }, 'beta')), [b64(1)], 'a read again gives it again');
});

test('a tall card’s picture comes in parts, and the answer says what it leaves out', async () => {
  const f = await withBrowser({ capture: async () => ({ parts: [shot(1), shot(2)], total: 9000, shown: 3000, blocked: 1 }) });
  const out = await f.call('show_block', { block: review() });
  assert.deepEqual(data(out), [b64(1), b64(2)]);
  assert.match(text(out), /top 3,000 of its 9,000 px/);
  assert.match(text(out), /1 picture from another site/);
});

test('an agent that prints a tool’s whole answer, as Codex’s scripts do, gets the picture as a file to open', async () => {
  const f = await withBrowser({ capabilities: CODEX_CAPABILITIES });
  const shown = await f.call('show_block', { block: table() });
  const read = await f.call('read_message', { id: 'who' }, 'beta');
  const viewed = await f.call('view_app', { appId: 'who' });
  for (const out of [shown, read, viewed]) {
    assert.deepEqual(data(out), [], 'no image, which it would print as text');
    const path = /(\/\S+\.postbox\/view\/card-\S+\.png)/.exec(text(out))?.[1];
    assert.ok(path, text(out));
    assert.deepEqual(await readFile(path), shot(1));
  }
});

test('before the person has answered about the browser, the answer names view_app and asks the person nothing', async () => {
  const f = await withBrowser({ answer: null });
  const out = await f.call('show_block', { block: review() });
  assert.deepEqual(data(out), []);
  assert.match(text(out), /view_app \{ appId: "plan" \}/);
  assert.equal(
    f.rt.store.items(f.t.id).some((/** @type {any} */ i) => i.kind === 'viewask'),
    false,
  );
});

test('a person who said “Not now”, and a backend that sees no images, get the answer as it was', async () => {
  for (const o of [{ answer: /** @type {const} */ ('declined') }, { capabilities: {} }]) {
    const f = await withBrowser(o);
    const out = await f.call('show_block', { block: review() });
    assert.deepEqual(data(out), []);
    assert.doesNotMatch(text(out), /view_app|picture/);
    assert.equal(f.asked.length, 0);
  }
});

test('a card still shows when its picture can’t be taken, and the answer says so', async () => {
  const f = await withBrowser({
    capture: async () => {
      throw new Error('The page broke.');
    },
  });
  const out = await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) });
  assert.equal(out.result.isError, false);
  assert.match(text(out), /^Shown block plan\./);
  assert.match(text(out), /couldn’t take a picture of it: The page broke\./);
  assert.ok(f.turnsOf('beta').length > 1, 'its reviewer’s turn ran');
});

test('code, and a card that only counts progress, get no picture', async () => {
  const f = await withBrowser();
  const code = { id: 'c', type: 'review', version: 1, format: 'code', language: 'js', content: 'let a = 1;', fallback: 'Code.' };
  const progress = { id: 'p', type: 'progress', version: 1, steps: [{ id: 's', label: 'Build', state: 'running' }], fallback: 'Progress.' };
  for (const block of [code, progress]) {
    const out = await f.call('show_block', { block });
    assert.equal(out.result.isError, false, text(out));
    assert.deepEqual(data(out), []);
  }
  assert.equal(f.asked.length, 0);
});

test('view_app takes a card’s id too', async () => {
  const f = await withBrowser();
  await f.call('show_block', { block: table() });
  const out = await f.call('view_app', { appId: 'who' }, 'beta');
  assert.equal(out.result.isError, false, text(out));
  assert.deepEqual(data(out), [b64(1)]);
});
