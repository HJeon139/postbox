// The person’s messages, whole again on the first turn after a compaction (server/standing-ask.mjs, #2035).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedText } from '../server/standing-ask.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const OTHER =
  'Please rewrite the landing page so that it’s half as long, keep the three customer quotes, and tell me which sentences you cut and why each could go.';
const RULE = 'Eight helpers are waiting for the gate, and it is now the slowest thing in the room, so here is a change. Leave the full check to CI.';
const said = (/** @type {string} */ id, /** @type {string} */ text, to = ['developer']) => ({ id, text, to });
/** n messages of about 300 characters. @param {number} n @param {string[]} [to] */
const more = (n, to) => Array.from({ length: n }, (_, i) => said(`it_${i}`, `${i} ${OTHER} ${OTHER}`, to));
/** What a turn is given on the developer’s first turn after a compaction, and on any other. @param {any[]} items */
const after = (items, left = 0) => askedText({ said: items, left, again: 'developer' });
const usual = (/** @type {any[]} */ items) => askedText({ said: items, left: 0 });

test('#2035 after a compaction, a rule in a message the turn would cut is there whole, however it’s worded', () => {
  const items = [said('it_rule', RULE), ...more(40)];
  assert.ok(!usual(items).includes('Leave the full check to CI.'), 'cut off in any other turn');
  assert.ok(after(items).includes(`[it_rule] To developer: ${RULE}`));
  assert.match(after(items), /^Your conversation was summarized/m);
  assert.ok(!usual(items).includes('summarized'));
  const long = [said('it_long', `${OTHER.repeat(12)} ${RULE}`)];
  assert.ok(!usual(long).includes(RULE));
  assert.ok(after(long).includes(RULE), 'also at the end of one long message');
});

test('#2035 messages to other agents don’t take the room from those to the agent or to everyone', () => {
  const items = [said('it_rule', RULE), said('it_all', `${OTHER} ${RULE}`, []), ...more(190, ['beta'])];
  const text = after(items);
  assert.ok(text.includes(`[it_rule] To developer: ${RULE}`));
  assert.ok(text.includes(`[it_all] To the room: ${OTHER} ${RULE}`));
  assert.ok(text.length < 8_000, `${text.length} characters`);
  assert.match(text, /^\d+ earlier ones aren’t listed/m);
});

test('#2035 what it adds is bounded, the newest first, and the rest are still counted', () => {
  const items = Array.from({ length: 200 }, (_, i) => said(`it_${i}`, `${i} ${OTHER.repeat(5)}`));
  const text = after(items, 1_000);
  assert.ok(text.length < 66_000, `${text.length} characters`);
  const ids = [...text.matchAll(/^\[it_(\d+)\]/gm)].map((m) => Number(m[1]));
  assert.deepEqual(
    ids,
    Array.from({ length: ids.length }, (_, i) => 200 - ids.length + i),
  );
  assert.match(text, new RegExp(`^${1_200 - ids.length} earlier ones aren’t listed`, 'm'));
  assert.match(after([said('it_huge', 'y'.repeat(50_000))]), /y… \(read_message \{ id: "it_huge" \} has the rest\)/);
});

test('#2035 in a real room, the turn after a compaction is given them again, once, and a turn that failed doesn’t use it up', async () => {
  const { rt, adapter, t } = setup();
  /** @type {boolean[]} */
  const given = [];
  const turn =
    (act = async (/** @type {any} */ _c) => {}) =>
    async (/** @type {any} */ c) => {
      given.push(Boolean(c.asked.again));
      await act(c);
      await c.text('Done.');
    };
  const go = async (/** @type {any} */ act, text = '@alpha go on') => {
    adapter.next.push(turn(act));
    rt.sendMessage(t.id, { text });
    await settle(rt);
  };
  await go();
  await go((/** @type {any} */ c) => c.compaction({ kept: 10, total: 100, summary: 's' }));
  await go(async () => {
    throw new Error('It broke.');
  });
  await go();
  await go();
  await go((/** @type {any} */ c) => c.compaction({ kept: 10, total: 100, summary: 's' }));
  await go();
  assert.deepEqual(given, [false, false, true, true, false, false, true]);
});

test('#2035 a command isn’t given them, so it doesn’t use it up', async () => {
  const { rt, adapter, t } = setup();
  const dues = [];
  const run = async (/** @type {string} */ text, act = async (/** @type {any} */ _c) => {}) => {
    adapter.next.push(async (/** @type {any} */ c) => {
      dues.push(Boolean(c.asked.again));
      await act(c);
      await c.text('Done.');
    });
    rt.sendMessage(t.id, { text });
    await settle(rt);
  };
  await run('@alpha go on', (c) => c.compaction({ kept: 10, total: 100, summary: 's' }));
  const se = rt.sessions.in(t.id).find((/** @type {any} */ s) => s.handle === 'alpha');
  const at = () => rt.s.sessions[se.id].asksAt;
  rt.turnService.run(se.id, { kind: 'user', text: '/context', slash: true });
  adapter.next.push(async (/** @type {any} */ c) => c.text('Done.'));
  await settle(rt);
  assert.equal(at(), undefined);
  await run('@alpha go on');
  assert.equal(at(), 1);
  assert.deepEqual(dues, [false, true]);
});
