// Card pictures in a busy room (designs/architecture/card-pictures.md): a few are drawn at a time, one that hangs doesn’t
// make every later card wait, and a picture that looks the same isn’t sent, or paid for, again.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { viewOf } from '../server/view-app/view-of.mjs';
import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { allowNow, b64, DRAFT, data, review, shot, table, text, withBrowser } from './card-pictures-room.mjs';

const one = (/** @type {number} */ n) => ({ parts: [shot(n)], total: 20, shown: 20, blocked: 0 });
const called = (/** @type {string} */ id) => ({ ...table(id), id });

/** What these blocks’ answers were, all shown at once. @param {any} f @param {any[]} blocks */
const together = (f, blocks) =>
  f.during('alpha', async (/** @type {any} */ c) => {
    const all = await Promise.all(blocks.map((block) => f.mcp(c, f.sa, 'show_block', { block })));
    c.text('Shown.');
    return all;
  });

test('cards shown at once are drawn a few at a time, and each gets its picture', async () => {
  let now = 0;
  let most = 0;
  const f = await withBrowser({
    capture: async (_, n) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 15));
      now -= 1;
      return one(n);
    },
  });
  const all = await together(
    f,
    Array.from({ length: 12 }, (_, i) => called(`card-${i}`)),
  );
  assert.ok(all.every((/** @type {any} */ out) => data(out).length === 1));
  assert.ok(most > 1 && most <= 3, `${most} at once`);
});

test('after a capture hangs, later cards skip theirs at once, view_app still tries, and a while later they come again', async (t) => {
  let hangs = true;
  const f = await withBrowser({ capture: (_, n) => (hangs ? new Promise(() => {}) : Promise.resolve(one(n))) });
  // More than are drawn at a time: those still queued don’t wait their own 8 seconds after the hang.
  const began = Date.now();
  for (const out of await together(
    f,
    Array.from({ length: 6 }, (_, i) => called(`first-${i}`)),
  ))
    assert.match(text(out), /couldn’t take a picture/);
  assert.ok(Date.now() - began < 10_000);
  const tried = f.asked.length;
  const at = Date.now();
  for (const id of ['second', 'third'])
    assert.match(text(await f.call('show_block', { block: called(id) })), /couldn’t take a picture of it: .*view_app \{ appId/);
  assert.ok(Date.now() - at < 2000, 'neither waited');
  assert.equal(f.asked.length, tried, 'nor was drawn');
  hangs = false;
  assert.equal(data(await f.call('view_app', { appId: 'second' })).length, 1, 'an agent that asks gets a try');
  t.mock.method(Date, 'now', () => at + 5 * 60_000);
  assert.equal(data(await f.call('show_block', { block: called('fourth') })).length, 1);
});

test('a reviewer’s turn during the pause doesn’t count as a try of its picture', async () => {
  let hangs = false;
  const f = await withBrowser({ capture: (_, n) => (hangs ? new Promise(() => {}) : Promise.resolve(one(n))) });
  hangs = true;
  await f.call('show_block', { block: table() });
  hangs = false;
  await f.call('show_block', { block: review(DRAFT, { required: ['beta'] }) });
  for (let turn = 0; turn < 3; turn++) {
    f.rt.sendMessage(f.t.id, { text: '@beta go on' });
    await f.idle();
  }
  const carried = () =>
    f.turnsOf('beta').filter((/** @type {any} */ g) => g.message.attachedPictures?.some((/** @type {any} */ p) => p.name === 'plan.png')).length;
  assert.equal(carried(), 0);
  await f.call('view_app', { appId: 'who' });
  f.rt.sendMessage(f.t.id, { text: '@beta go on' });
  await f.idle();
  assert.equal(carried(), 1, 'a picture that worked ends the pause');
});

test('a change that leaves a card looking the same sends no picture again, and says so', async () => {
  const f = await withBrowser({ capture: async () => one(1) });
  assert.deepEqual(data(await f.call('show_block', { block: table() })), [b64(1)]);
  const same = await f.call('update_block', { block: { ...table(), fallback: 'Who, in words.' } });
  assert.equal(same.result.isError, false, text(same));
  assert.deepEqual(data(same), []);
  assert.match(text(same), /picture is the same as the one you have/);
  assert.deepEqual(data(await f.call('read_message', { id: 'who' })), [b64(1)], 'a read still gives it');
});

test('a reviewer’s picture turned away from the queue isn’t a try of it: it comes once the browser works', async () => {
  let hangs = true;
  const f = await withBrowser({ answer: null, capture: (_, n) => (hangs ? new Promise(() => {}) : Promise.resolve(one(n))) });
  for (let n = 0; n < 5; n++) await f.call('show_block', { block: { ...review(DRAFT, { required: ['beta'] }), id: `plan-${n}` } });
  allowNow(f);
  // Each turn starts after the pause of the one before.
  const now = Date.now.bind(Date);
  let shift = 0;
  const later = mock.method(Date, 'now', () => now() + shift);
  const turn = async () => {
    f.rt.sendMessage(f.t.id, { text: '@beta go on' });
    await f.idle();
    shift += 5 * 60_000;
  };
  await turn();
  await turn();
  hangs = false;
  for (let n = 0; n < 3; n++) await turn();
  later.mock.restore();
  const came = new Set(f.turnsOf('beta').flatMap((/** @type {any} */ g) => (g.message.attachedPictures ?? []).map((/** @type {any} */ p) => p.name)));
  for (const n of [3, 4]) assert.ok(came.has(`plan-${n}.png`), [...came].join(', '));
});

test('“the same picture” is said only of one the agent was given whole, and saw last', async () => {
  let drawn = /** @type {any} */ (null);
  const f = await withBrowser({ capture: async () => drawn });
  const change = (/** @type {string} */ words) => f.call('update_block', { block: { ...table(), fallback: words } });
  const SAME = /the same as/;

  drawn = { ...one(1), parts: [Buffer.alloc(REVIEW_PICTURES.bytes + 1)] };
  await f.call('show_block', { block: table() });
  assert.doesNotMatch(text(await change('one')), SAME, 'it was too large to give');

  drawn = { ...one(1), total: 9000 };
  await change('two');
  drawn = { ...one(1), total: 12_000 };
  assert.doesNotMatch(text(await change('three')), SAME, 'it grew below what the picture shows');

  const before = drawn;
  drawn = one(2);
  viewOf(f.rt).noteWindow({ width: 1600, height: 900, column: 800, theme: 'dark' });
  assert.deepEqual(data(await f.call('view_app', { appId: 'who' })), [b64(2)]);
  drawn = before;
  assert.doesNotMatch(text(await change('four')), SAME, 'it has seen another since');
});

test('view_app on a card that waits its turn moves it to the front, and a pause doesn’t turn it away', async () => {
  /** @type {(() => void)[]} */
  const finish = [];
  const f = await withBrowser({ capture: (_, n) => new Promise((ok) => finish.push(() => ok(one(n)))) });
  const all = f.during('alpha', async (/** @type {any} */ c) => {
    const shown = Array.from({ length: 6 }, (_, i) => f.mcp(c, f.sa, 'show_block', { block: called(`card-${i}`) }));
    while (finish.length < 3) await new Promise((r) => setTimeout(r, 5));
    const viewed = f.mcp(c, f.sa, 'view_app', { appId: 'card-5' });
    await new Promise((r) => setTimeout(r, 20));
    finish[0]();
    while (finish.length < 4) await new Promise((r) => setTimeout(r, 5));
    const next = f.asked[3].itemId;
    for (let i = 1; i < 6; i++) {
      while (finish.length <= i) await new Promise((r) => setTimeout(r, 5));
      finish[i]();
    }
    assert.equal(data(await viewed).length, 1);
    await Promise.all(shown);
    c.text('Done.');
    return next;
  });
  assert.equal(await all, f.rt.store.items(f.t.id).find((/** @type {any} */ i) => i.block?.id === 'card-5').id);
});

test('a draw that throws at once frees its place', async () => {
  const f = await withBrowser();
  const { browser } = viewOf(f.rt);
  const works = browser.captureCard;
  browser.captureCard = () => {
    throw new Error('Broken.');
  };
  for (let n = 0; n < 4; n++) assert.match(text(await f.call('show_block', { block: called(`bad-${n}`) })), /Broken\./);
  browser.captureCard = works;
  assert.equal(data(await f.call('show_block', { block: called('good') })).length, 1);
});
