// A review send that stopped partway (#2217; the owner, 17 December 2026): a wake armed as each part waits, and again
// as Postbox starts, lets its waiting parts go 10 minutes after the newest came, though no part and no message comes to
// wake its agent.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { armStall } from '../server/review-stall.mjs';
import { Store } from '../server/store.mjs';
import { STALL_MS } from '../shared/review-parts.mjs';
import { heldTurns, room } from './review-required-fixture.mjs';
import { setup, sleep } from './review-rereview-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const note = (/** @type {number} */ i) => ({ line: 3, text: `Point ${i}.` });
/** Part n of a send of `of`, of one comment. */
const partOf = (/** @type {number} */ n, /** @type {number} */ of) => ({ verdict: 'comment', comments: [note(n)], part: { send: 'send-1', n, of } });
const sends = (/** @type {any} */ s) => s.heard.filter((/** @type {any} */ h) => h.handle === 'author' && h.message.kind === 'event');

test('9.7 a part that waits as Postbox starts is let go 10 minutes after it came, with nothing else to wake its agent', async (t) => {
  const dir = tempDir('pb-review-stall-');
  const s = room({ store: await new Store(dir).load() });
  const id = s.item().id;
  await s.rt.act(s.t.id, id, 'submit', { verdict: 'comment', comments: [note(1), note(2)], part: { send: 'sent-1', n: 1, of: 2 } });
  await s.settle();
  const [part] = s.rt.delivery.waiting(s.se('author').id);
  assert.ok(part, 'the part waits');
  // Postbox stops: its timers go with it.
  for (const timer of s.rt.watchdogs) clearTimeout(timer);
  await s.done();
  await s.store.close();
  const store = await new Store(dir).load();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: part.at });
  const { rt, heard } = heldTurns(store);
  t.mock.timers.tick(STALL_MS);
  t.mock.timers.reset();
  for (let i = 0; i < 20 && !heard.length; i++) await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(heard.filter((h) => h.handle === 'author').length, 1, 'its agent was woken, and took it');
  for (const timer of rt.watchdogs) clearTimeout(timer);
  await store.close();
});

test('9.7 a part that waits arms a wake for when the send would stall, so nothing has to come to let it go', async () => {
  const s = setup();
  s.rt.delivery.stallMs = 5;
  await s.rt.act(s.t.id, s.item().id, 'submit', partOf(1, 2));
  // The wake is a timer: waited for until it fires, up to a deadline, so a loaded machine doesn't fail it.
  for (const until = Date.now() + 5_000; !sends(s).length && Date.now() < until; ) {
    await sleep(20);
    await s.settle();
  }
  assert.equal(sends(s).length, 1);
});

test('9.7 a stall wake that fires before the send has stalled waits for the stall, so the send still goes', async () => {
  const s = setup();
  await s.rt.act(s.t.id, s.item().id, 'submit', partOf(1, 2));
  await s.settle();
  const [part] = s.rt.delivery.waiting(s.author.id);
  // Node’s timers can fire up to 1 ms before Date.now() reaches the time they were set for. On a mock clock whose
  // Date reads 1 ms behind its timers while the wake comes due, that early fire is certain.
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: part.at });
  const now = Date.now;
  try {
    armStall(s.rt, s.author.id, part.at);
    Date.now = () => now() - 1;
    mock.timers.tick(STALL_MS);
    Date.now = now;
    mock.timers.tick(1);
  } finally {
    Date.now = now;
    mock.timers.reset();
  }
  await s.settle();
  assert.equal(sends(s).length, 1, 'let go once it stalled');
});
