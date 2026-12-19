// What an agent hears before it starts a temporary one on a harness whose quota is nearly used up (server/child-quota.mjs):
// the figures, once, and nothing starts until it calls again. On 16 December 2026 five helpers were at work on Codex at 98%
// of its 5 hours, since no agent could see that.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../../server/adapters/agy-capabilities.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
import { recordQuotaOf } from '../../server/quota-usage.mjs';
import { sessionOf, setup, until } from './child-room.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** A room on Codex, with Antigravity here too. */
const room = () => setup({ harnesses: { codex: { ...CODEX_CAPABILITIES, models: ['auto'] }, 'antigravity-cli': AGY_CAPABILITIES } });

/** @param {any} r @param {string} backend @param {[string, number, number?, any?][]} windows  name, used, resets in ms, more @param {{ host?: string | null, ago?: number }} [o] */
const used = (r, backend, windows, { host = null, ago = 0 } = {}) =>
  recordQuotaOf(
    r.rt,
    { id: host ? `${backend}@${host}` : backend, backend, host },
    { status: 'ok', windows: windows.map(([name, share, inMs = HOUR, more = {}]) => ({ name, used: share, resetsAt: Date.now() + inMs, ...more })) },
    Date.now() - ago,
  );

/** What each call answers, made in one turn. @param {any} r @param {any[]} calls */
async function asked(r, calls) {
  /** @type {any[]} */
  const said = [];
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    for (const args of calls) said.push(await c.tools.start_agent({ task: 'Run the tests', ...args }));
    c.text('Done.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => said.length === calls.length && !r.rt.turns.has(sessionOf(r, 'planner').id), 'the answers');
  return said;
}

test('a harness at 90% of its 5 hours starts nothing at first: the agent hears the figures, and calls again to start', async () => {
  const r = room();
  used(r, 'codex', [
    ['5 h', 0.98, 13 * MIN],
    ['7 d', 0.2, 72 * HOUR],
  ]);
  used(r, 'antigravity-cli', [['5 h', 0.52]]);
  const [first, again] = await asked(r, [{}, {}]);
  assert.equal(first.ok, false);
  assert.match(
    first.message,
    /^No agent started\. Codex has used 98% of its 5 hours, back at \d\d:\d\d\. Antigravity CLI has used 52% of its 5 hours\. Call again to start it on Codex anyway\.$/,
  );
  assert.equal(again.ok, true, 'the same task again');
  const [later] = await asked(r, [{ task: 'Another, later' }]);
  assert.equal(later.ok, true, `it was told: ${later.message}`);
});

test('the week counts too, with the day it’s back', async () => {
  const r = room();
  used(r, 'codex', [
    ['5 h', 0.1],
    ['7 d', 0.93, 72 * HOUR],
  ]);
  assert.match((await asked(r, [{}]))[0].message, /Codex has used 93% of its 7 days, back at [A-Z][a-z]{2} \d\d:\d\d\. Call again/);
});

test('five at once: none starts, and the figures come once', async () => {
  const r = room();
  used(r, 'codex', [['5 h', 0.95]]);
  const tasks = [1, 2, 3, 4, 5].map((n) => ({ task: `Part ${n}` }));
  const said = await asked(r, tasks);
  assert.deepEqual(
    said.map((x) => x.ok),
    Array(5).fill(false),
  );
  assert.equal(said.filter((x) => /95%/.test(x.message)).length, 1);
  assert.match(said[4].message, /^No agent started, as Codex’s quota is nearly used up\. Call again to start it anyway\.$/);
  // Their words too: once, under load, the second came back refused, and only `ok` was kept.
  const again = await asked(r, tasks.slice(0, 2));
  assert.deepEqual(
    again.map((x) => [x.ok, x.ok ? '' : x.message]),
    [
      [true, ''],
      [true, ''],
    ],
  );
});

test('each agent hears it, and one that hears it again after the reset has new figures', async () => {
  const r = room();
  used(r, 'codex', [['5 h', 0.95, HOUR]]);
  assert.equal((await asked(r, [{}]))[0].ok, false);
  used(r, 'codex', [['5 h', 0.96, 6 * HOUR]]);
  assert.match((await asked(r, [{}]))[0].message, /96%/);
});

for (const [what, set] of /** @type {[string, (r: any) => void][]} */ ([
  ['room left', (r) => used(r, 'codex', [['5 h', 0.89]])],
  ['no figures', () => {}],
  ['figures over an hour old', (r) => used(r, 'codex', [['5 h', 0.98, 3 * HOUR]], { ago: 61 * MIN })],
  ['a window past its reset', (r) => used(r, 'codex', [['5 h', 0.98, -MIN]])],
  [
    'only another model’s limit used up',
    (r) =>
      used(r, 'codex', [
        ['5 h', 0.98, HOUR, { limit: 'gpt-6-astra' }],
        ['5 h', 0.1],
      ]),
  ],
  ['only another harness used up', (r) => used(r, 'antigravity-cli', [['5 h', 0.99]])],
  [
    'another account of it used up, on a host',
    (r) => {
      used(r, 'codex', [['5 h', 0.1, HOUR]]);
      used(r, 'codex', [['5 h', 0.99, 2 * HOUR]], { host: 'ho_1' });
    },
  ],
]))
  test(`it starts at once with ${what}`, async () => {
    const r = room();
    set(r);
    assert.equal((await asked(r, [{}]))[0].ok, true);
  });

test('the same account on a host counts: one that resets at the same minute', async () => {
  const r = room();
  used(r, 'codex', [['5 h', 0.6, HOUR]], { ago: 20 * MIN });
  used(r, 'codex', [['5 h', 0.97, HOUR + 5_000]], { host: 'ho_1' });
  assert.match((await asked(r, [{}]))[0].message, /Codex has used 97% of its 5 hours/);
});

test('naming another harness asks about that one', async () => {
  const r = room();
  used(r, 'codex', [['5 h', 0.2]]);
  used(r, 'antigravity-cli', [['5 h', 0.92]]);
  const [said] = await asked(r, [{ harness: 'antigravity-cli' }]);
  assert.match(said.message, /Antigravity CLI has used 92% .* Codex has used 20% of its 5 hours\. Call again to start it on Antigravity CLI anyway\./);
});
