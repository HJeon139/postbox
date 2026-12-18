// A review send that stopped partway, with Postbox started again (#2217; the owner, 17 December 2026): its waiting part
// is let go 10 minutes after it came, though no part and no message comes to wake its agent.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { STALL_MS } from '../shared/review-parts.mjs';
import { heldTurns, room } from './review-required-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const note = (/** @type {number} */ i) => ({ line: 3, text: `Point ${i}.` });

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
